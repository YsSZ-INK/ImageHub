import { handle, assertSameOrigin, ok } from "@/lib/api";
import { requireApiUser } from "@/lib/session";
import { rotateImage } from "@/server/image.service";
import { z } from "zod";

export const runtime = "nodejs";

const bodySchema = z.object({ deg: z.union([z.literal(90), z.literal(180), z.literal(270)]) });

// 把灯箱里本地预览的旋转真正写回服务器（仅图片主人/超级管理员）：
// deg 为顺时针角度（90 / 180 / 270），由前端把用户累计的本地角度传上来
export const POST = handle(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  assertSameOrigin(req);
  const viewer = await requireApiUser();
  const { id } = await params;
  const { deg } = bodySchema.parse(await req.json());
  return ok(await rotateImage(id, viewer, deg));
});
