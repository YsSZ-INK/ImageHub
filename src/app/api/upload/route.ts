import { NextResponse } from "next/server";
import { handle, assertSameOrigin, AppError } from "@/lib/api";
import { requireApiUser } from "@/lib/session";
import { getSettings, envMaxUploadMB } from "@/lib/settings";
import { uploadImages, assertAlbumAccess, normalizeUploadVisibility } from "@/server/image.service";
import { detectVideoMime } from "@/lib/image";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";

// 上传：multipart，多文件并发（服务端串行处理防 OOM），限流 + MIME/魔数校验 + 配额
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const user = await requireApiUser();

  const rl = await rateLimit(`upload:${user.id}`, 60, 60_000);
  if (!rl.success) throw new AppError("上传过于频繁，请稍后再试", 429);

  const settings = await getSettings();
  const maxMB = Math.min(settings.maxUploadMB, envMaxUploadMB() || settings.maxUploadMB);
  const maxBytes = maxMB * 1024 * 1024;

  // Content-Length 预检：formData() 会把整个请求体先读入内存再逐文件校验，
  // 超大请求体可能撑爆内存；上限取 20 文件 × 单文件上限 + 1MB 表单开销。
  // 头缺失（chunked 传输）时无法判定，放行交由后续逐文件校验兜底。
  // 视频不受单文件上限约束，大视频由前端走分片上传（见 upload-dropzone）。
  const clRaw = req.headers.get("content-length");
  if (clRaw) {
    const cl = Number(clRaw);
    if (Number.isFinite(cl) && cl > maxBytes * 20 + 1024 * 1024) {
      throw new AppError("请求体过大", 413);
    }
  }

  const form = await req.formData();
  const files = form.getAll("file").filter((f): f is File => f instanceof File);
  if (files.length === 0) throw new AppError("缺少文件", 400);
  if (files.length > 20) throw new AppError("单次最多上传 20 个文件", 400);

  // 可选相册：上传后挂到指定相册（须属于本人）
  const albumIdRaw = form.get("albumId");
  const albumId = typeof albumIdRaw === "string" && albumIdRaw ? albumIdRaw : null;
  await assertAlbumAccess(user, albumId);
  // 可选可见性：默认私有；公开 = 进画廊候选（普通用户仍需审核）
  const visibility = normalizeUploadVisibility(form.get("visibility"));
  // 用途：图文动态传 post，可按站点设置写入独立存储位置；其余一律走主上传目标
  const purpose = form.get("purpose") === "post" ? ("post" as const) : ("image" as const);

  const payloads: { buf: Buffer; name: string; contentType: string }[] = [];
  for (const f of files) {
    // 不依赖浏览器声明的 MIME（拖拽文件可能为空或非标准值），统一交给魔数校验
    const buf = Buffer.from(await f.arrayBuffer());
    // 大小上限只约束图片；视频不设单文件上限（仅受用户存储配额约束）
    if (!detectVideoMime(buf) && f.size > maxBytes) {
      throw new AppError(`图片 ${f.name} 超过大小上限 ${maxMB}MB`, 413);
    }
    payloads.push({ buf, name: f.name || "image", contentType: f.type });
  }

  const { results } = await uploadImages(user, payloads, { albumId, visibility, purpose });
  const successCount = results.filter((r) => !("error" in r)).length;
  return NextResponse.json({ ok: true, data: { results, successCount } }, { status: successCount > 0 ? 201 : 400 });
});
