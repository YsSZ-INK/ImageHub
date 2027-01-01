import { handle, assertSameOrigin, ok } from "@/lib/api";
import { requireApiUser } from "@/lib/session";
import { purgeImage } from "@/server/image.service";
import { logActivity } from "@/server/audit.service";

export const runtime = "nodejs";

// 彻底删除照片：删库记录 + 删存储对象（仅图片主人/超级管理员），用于日常记录里处置违规照片
export const DELETE = handle(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  assertSameOrigin(req);
  const viewer = await requireApiUser();
  const { id } = await params;
  await purgeImage(id, viewer);
  await logActivity(viewer.id, "delete", "彻底删除了一张照片");
  return ok({ message: "照片已彻底删除" });
});
