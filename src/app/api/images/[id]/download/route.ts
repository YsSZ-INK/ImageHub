import { handle } from "@/lib/api";
import { serveMediaFile } from "@/server/media-file.service";

export const runtime = "nodejs";

// 受保护下载：未登录 401；带 attachment 头。
// 复用 raw 的流式/Range 实现——整文件读进 Buffer 会让大视频下载直接把进程内存打满
export const GET = handle(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  return serveMediaFile(req, id, { download: true, requireLogin: true });
});
