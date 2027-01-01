import { NextResponse } from "next/server";
import { AppError } from "@/lib/api";
import { getCurrentUser } from "@/lib/session";
import {
  getImageForView,
  getImageForPublicView,
  type PublicImageSnapshot,
} from "@/server/image.service";
import { getStorageFor } from "@/lib/storage";
import { getRawCached, RAW_CACHE_MAX_FILE } from "@/lib/raw-cache";
import { getSettings } from "@/lib/settings";

/**
 * 原文件响应（图片原图 / 视频原片），/raw 与 /download 共用：
 * - PUBLIC：免登录直链（外链），响应可公开缓存；匿名请求走 Redis/内存缓存快照免查库
 * - UNLISTED（友链）：登录任意账户可见，未登录 401
 * - PRIVATE：仅本人 / 管理员（未登录 401）
 * - 校验可见性（防 IDOR），响应不暴露存储 key
 * - 视频（<video> 拖动进度条）依赖 Range 请求：支持单区间 bytes=start-end，返回 206
 *
 * download=true 时附带 Content-Disposition（下载而非内联），并要求调用方已校验登录。
 * 抽到独立服务的目的是让下载接口复用这里的流式/Range 能力，避免整文件读入内存。
 */
export async function serveMediaFile(
  req: Request,
  id: string,
  opts: { download?: boolean; requireLogin?: boolean; original?: boolean } = {}
) {
  const { download = false, requireLogin = false, original = false } = opts;
  const viewer = await getCurrentUser();
  if (requireLogin && !viewer) {
    return NextResponse.json({ ok: false, error: "未登录" }, { status: 401 });
  }
  // 匿名高频直链：公开图优先取缓存行快照（0 次查库）；未命中 / 非公开 / 登录用户走完整校验
  let img: PublicImageSnapshot | null = null;
  if (!viewer) img = await getImageForPublicView(id);
  if (!img) img = await getImageForView(id, viewer);

  // 公开图原图直连对象存储：图片字节不再经本站中转。
  // 仅匿名 + 非下载生效——私有/友链图必须经过鉴权，跳转等于绕过；download=1 需本站附带原始文件名。
  if (!viewer && !download && img.storage.startsWith("r2")) {
    const base = (await getSettings()).r2PublicBase;
    if (base) {
      // 对象键逐段编码：中文 / 空格 / # 等字符原样拼进 URL 会被截断或解析错
      const keyPath = img.storageKey.split("/").map(encodeURIComponent).join("/");
      return new NextResponse(null, {
        status: 302,
        headers: {
          // 带 ?v= 版本号：旋转等原位重写后 URL 必变，避免 CDN 命中旧图
          Location: `${base}/${keyPath}?v=${img.version}`,
          // 302 只让浏览器短暂记住，改回代理后能较快生效
          "Cache-Control": "public, max-age=300",
        },
      });
    }
  }

  // 按记录的实际存放位置取文件（local / r2）
  const storage = await getStorageFor(img.storage);
  // 要「真原图」时优先取另存的原始字节（未重编码、未剥 EXIF）；没有原件（动图 / 老数据）回落到存储文件
  const useOriginal = original && !!img.originalKey;
  const key = useOriginal ? (img.originalKey as string) : img.storageKey;
  const contentType = useOriginal && img.originalMime ? img.originalMime : img.mimeType;

  const headers: Record<string, string> = {
    "Content-Type": contentType,
    // 公开图可能被改私有 / 删除，因此不能发 immutable 长缓存：否则已持有旧 URL 的匿名访客或 CDN
    // 在一年内仍能取到内容（等于访问控制被绕过）。5 分钟足够覆盖撤回，配合下方 ETag 304，
    // 重复访问的额外成本仅为一次条件请求，远小于「删了图还人人可见」的风险。
    "Cache-Control": `${viewer ? "private" : "public"}, max-age=300`,
    // 版本号参与 ETag：旋转等原位重写后 ETag 随之变化，配合 max-age 也不会拿到旧内容
    ETag: `W/"${img.id}-${img.version}${useOriginal ? "-orig" : ""}"`,
    "X-Content-Type-Options": "nosniff",
  };
  if (download && viewer) {
    // 下载一律给原件：文件名与内容保持一致（另存原件时用原始扩展名）
    const dlName = useOriginal ? img.filename.replace(/\.[^.]+$/, `.${(contentType.split("/")[1] ?? "jpg").replace("jpeg", "jpg")}`) : img.filename;
    headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(dlName)}`;
  }

  // 条件请求：内容未变直接 304（带 Range 的请求不参与，交给下面的区间逻辑）
  if (!req.headers.get("range") && req.headers.get("if-none-match") === headers.ETag) {
    return new NextResponse(null, {
      status: 304,
      headers: { ETag: headers.ETag, "Cache-Control": headers["Cache-Control"] },
    });
  }

  // 原文件一律先取总大小；视频/大文件走流式，避免整文件读进内存拖垮服务
  let total: number;
  try {
    total = await storage.getSize(key);
  } catch {
    throw new AppError("文件缺失", 404);
  }
  // 视频（任意大小，需 Range 拖动）与超过缓存上限的图片走流式；其余图片走磁盘缓存路径
  const isVideo = img.mimeType.startsWith("video/");
  const streamIfLarge = isVideo || total > RAW_CACHE_MAX_FILE;

  // Range 请求：流式返回 206，视频首帧/拖动进度条只传所需区间
  const rangeHeader = req.headers.get("range");
  const match = rangeHeader ? /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim()) : null;
  if (match && (match[1] !== "" || match[2] !== "")) {
    let start: number;
    let end: number;
    if (match[1] === "") {
      // 后缀区间：bytes=-N 取末尾 N 字节
      const n = parseInt(match[2] || "0", 10) || 0;
      start = Math.max(0, total - n);
      end = total - 1;
    } else {
      start = parseInt(match[1], 10);
      end = match[2] === "" || parseInt(match[2], 10) >= total ? total - 1 : parseInt(match[2], 10);
    }
    if (start > end || start >= total) {
      return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
    }
    try {
      const { body, length } = await storage.getRange(key, start, end + 1);
      return new NextResponse(body, {
        status: 206,
        headers: {
          ...headers,
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Accept-Ranges": "bytes",
          "Content-Length": String(length),
        },
      });
    } catch {
      throw new AppError("文件缺失", 404);
    }
  }

  // 大文件无 Range 请求（下载 / 浏览器直接打开）：并行分片流式整发——
  // 多连接同时回源、按序写出，慢回源网络（国内访问 R2）下下载提速 2-4 倍
  if (streamIfLarge) {
    try {
      if (storage.getParallelStream) {
        const body = await storage.getParallelStream(key, total);
        return new NextResponse(body, {
          headers: { ...headers, "Accept-Ranges": "bytes", "Content-Length": String(total) },
        });
      }
      const { body, length } = await storage.getRange(key, 0, total);
      return new NextResponse(body, {
        headers: { ...headers, "Accept-Ranges": "bytes", "Content-Length": String(length) },
      });
    } catch {
      throw new AppError("文件缺失", 404);
    }
  }

  // 小文件（图片为主）：整读返回；原图走磁盘 LRU 缓存——看过一次永久本地化，之后再访问免跨网回源
  let buf: Buffer;
  try {
    buf = isVideo ? await storage.get(key) : await getRawCached(`${img.storage}:${key}`, () => storage.get(key));
  } catch {
    throw new AppError("文件缺失", 404);
  }
  headers["Accept-Ranges"] = "bytes";
  return new NextResponse(new Uint8Array(buf), { headers });
}
