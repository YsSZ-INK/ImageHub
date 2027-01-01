import { handle, assertSameOrigin, ok } from "@/lib/api";
import { requireApiUser } from "@/lib/session";
import { markNotificationsRead } from "@/server/notification.service";
import { z } from "zod";

export const runtime = "nodejs";

// 标记已读：{ ids: [...] } 指定几条；{ all: true } 全部已读；不传按全部已读处理
const bodySchema = z.object({
  ids: z.array(z.string()).optional(),
  all: z.boolean().optional(),
});

export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const viewer = await requireApiUser();
  const body = bodySchema.parse(await req.json().catch(() => ({})));
  return ok(await markNotificationsRead(viewer, body.all ? undefined : body.ids));
});
