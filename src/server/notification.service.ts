import { prisma } from "@/lib/db";
import type { Viewer } from "@/server/image.service";

// 站内通知（顶栏铃铛）：访问申请与审批结果、动态评论与回复、照片/评论/动态被删除、
// 账号与配额变动、审核结果。通知是旁路能力——写入失败只记日志，绝不影响主流程
export type NotificationType =
  | "access_request" // 收到别人的图片查看申请
  | "access_result" // 我发出的申请被同意 / 拒绝 / 撤销
  | "comment" // 有人评论了我的动态
  | "reply" // 有人回复了我（只发给被回复的人）
  | "comment_deleted" // 我的评论被管理员删除
  | "post_deleted" // 我的动态被管理员删除
  | "image_deleted" // 我的照片被管理员删除
  | "image_approved" // 我上传的待审图片通过了审核
  | "account" // 账号被封禁 / 解封
  | "quota"; // 存储配额被管理员调整

// 面板上的分组筛选（对应一组 type），all 不加过滤
export type NotificationGroup = "all" | "access" | "comment" | "delete" | "system";

const GROUP_TYPES: Record<Exclude<NotificationGroup, "all">, NotificationType[]> = {
  access: ["access_request", "access_result"],
  comment: ["comment", "reply"],
  delete: ["image_deleted", "comment_deleted", "post_deleted"],
  system: ["image_approved", "account", "quota"],
};

export type NotificationDTO = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
};

function toDTO(n: {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
}): NotificationDTO {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    link: n.link,
    readAt: n.readAt ? n.readAt.toISOString() : null,
    createdAt: n.createdAt.toISOString(),
  };
}

// 懒清理：通知只留 90 天，每小时最多跑一次（与回收站清理同一思路）
let lastPruneAt = 0;
function pruneLazy(userId: string) {
  if (Date.now() - lastPruneAt < 3600_000) return;
  lastPruneAt = Date.now();
  const cutoff = new Date(Date.now() - 90 * 24 * 3600_000);
  void prisma.notification.deleteMany({ where: { userId, createdAt: { lt: cutoff } } }).catch(() => {});
}

export async function createNotification(input: {
  userId: string;
  type: NotificationType;
  title: string;
  body?: string | null;
  link?: string | null;
}): Promise<void> {
  try {
    await prisma.notification.create({
      data: {
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body ?? null,
        link: input.link ?? null,
      },
    });
    pruneLazy(input.userId);
  } catch (e) {
    console.error("[notify] 写入通知失败:", e);
  }
}

export async function countUnread(userId: string): Promise<number> {
  return prisma.notification.count({ where: { userId, readAt: null } });
}

// 通知列表（时间倒序 + 游标分页 + 分组筛选），同时回传未读数，铃铛红点与列表共用一次请求
export async function listNotifications(
  viewer: Viewer,
  opts?: { cursor?: string; take?: number; group?: NotificationGroup }
) {
  const take = opts?.take ?? 20;
  const group = opts?.group ?? "all";
  const rows = await prisma.notification.findMany({
    where: {
      userId: viewer.id,
      ...(group === "all" ? {} : { type: { in: GROUP_TYPES[group] } }),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(opts?.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  });
  const hasMore = rows.length > take;
  const unread = await countUnread(viewer.id);
  return { items: rows.slice(0, take).map(toDTO), nextCursor: hasMore ? rows[take - 1].id : null, unread };
}

// 标记已读：传 ids 只标记这几条，不传（或空数组）则全部已读
export async function markNotificationsRead(viewer: Viewer, ids?: string[]) {
  await prisma.notification.updateMany({
    where: { userId: viewer.id, readAt: null, ...(ids && ids.length > 0 ? { id: { in: ids } } : {}) },
    data: { readAt: new Date() },
  });
  return { unread: await countUnread(viewer.id) };
}

// 删除通知：传 ids 删这几条，不传则清空全部（只能删自己的）
export async function deleteNotifications(viewer: Viewer, ids?: string[]) {
  const r = await prisma.notification.deleteMany({
    where: { userId: viewer.id, ...(ids && ids.length > 0 ? { id: { in: ids } } : {}) },
  });
  return { removed: r.count, unread: await countUnread(viewer.id) };
}
