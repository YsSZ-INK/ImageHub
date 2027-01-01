import { handle, assertSameOrigin, ok } from "@/lib/api";
import { requireApiUser } from "@/lib/session";
import { listNotifications, countUnread, deleteNotifications } from "@/server/notification.service";
import type { NotificationGroup } from "@/server/notification.service";
import { z } from "zod";

export const runtime = "nodejs";

const GROUPS: NotificationGroup[] = ["all", "access", "comment", "delete", "system"];

// 通知列表：countOnly=1 只回未读数（铃铛轮询用，最轻量）；
// 否则回最新通知 + 未读数，支持游标分页与分组筛选（全部 / 申请 / 评论 / 删除 / 系统）
export const GET = handle(async (req: Request) => {
  const viewer = await requireApiUser();
  const sp = new URL(req.url).searchParams;
  if (sp.get("countOnly") === "1") return ok({ unread: await countUnread(viewer.id) });
  const take = Math.min(Math.max(Number(sp.get("take") ?? 20) || 20, 1), 50);
  const g = sp.get("group") as NotificationGroup | null;
  return ok(
    await listNotifications(viewer, {
      cursor: sp.get("cursor") ?? undefined,
      take,
      group: g && GROUPS.includes(g) ? g : "all",
    })
  );
});

// 删除通知：{ ids: [...] } 删指定几条；{ all: true } 清空；不传按清空处理
const deleteSchema = z.object({
  ids: z.array(z.string()).optional(),
  all: z.boolean().optional(),
});

export const DELETE = handle(async (req: Request) => {
  assertSameOrigin(req);
  const viewer = await requireApiUser();
  const body = deleteSchema.parse(await req.json().catch(() => ({})));
  return ok(await deleteNotifications(viewer, body.all ? undefined : body.ids));
});
