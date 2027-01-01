import { handle } from "@/lib/api";
import { serveMediaFile } from "@/server/media-file.service";

export const runtime = "nodejs";

/**
 * 原文件访问（图片原图 / 视频原片）：实现见 media-file.service.ts。
 * - PUBLIC：免登录直链（外链），响应可公开缓存
 * - UNLISTED（友链）：登录任意账户可见，未登录 401
 * - PRIVATE：仅本人 / 管理员（未登录 401）
 * - 支持 Range（视频拖动）与 `?download=1`（附原始文件名）
 */
export const GET = handle(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const sp = new URL(req.url).searchParams;
  // orig=1 → 另存的未重编码原件（查看原图用）；无原件时自动回落到存储文件
  return serveMediaFile(req, id, {
    download: sp.get("download") === "1",
    original: sp.get("orig") === "1",
  });
});
