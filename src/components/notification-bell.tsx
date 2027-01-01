"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  CheckCheck,
  HardDrive,
  Images,
  Loader2,
  MessageSquare,
  ShieldAlert,
  Trash2,
  UserPlus,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type NotificationItem = {
  id: string;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
};

type Group = "all" | "access" | "comment" | "delete" | "system";

const GROUPS: { key: Group; label: string }[] = [
  { key: "all", label: "全部" },
  { key: "access", label: "申请" },
  { key: "comment", label: "评论" },
  { key: "delete", label: "删除" },
  { key: "system", label: "系统" },
];

// 相对时间：通知列表里用「几分钟前」比精确时间更好扫读
function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return "刚刚";
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86400_000) return `${Math.floor(diff / 3600_000)} 小时前`;
  if (diff < 7 * 86400_000) return `${Math.floor(diff / 86400_000)} 天前`;
  return new Date(iso).toLocaleDateString("zh-CN");
}

// 按通知类型给个图标，扫一眼就知道是申请 / 评论 / 删除 / 系统
function iconOf(type: string) {
  switch (type) {
    case "access_request":
    case "access_result":
      return <UserPlus className="h-4 w-4 text-sky-500" />;
    case "comment":
    case "reply":
      return <MessageSquare className="h-4 w-4 text-emerald-500" />;
    case "image_deleted":
    case "comment_deleted":
    case "post_deleted":
      return <Trash2 className="h-4 w-4 text-red-500" />;
    case "image_approved":
      return <Images className="h-4 w-4 text-violet-500" />;
    case "account":
      return <ShieldAlert className="h-4 w-4 text-amber-500" />;
    case "quota":
      return <HardDrive className="h-4 w-4 text-cyan-500" />;
    default:
      return <Bell className="h-4 w-4 text-muted-foreground" />;
  }
}

// 顶栏通知铃铛：未读红点 + 下拉面板（分组筛选 / 加载更多 / 单条删除 / 全部已读 / 清空）
export function NotificationBell() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState<Group>("all");
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const [more, setMore] = useState(false);

  // 未读数轮询：30 秒一次，只取计数（很轻）
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const res = await fetch("/api/notifications?countOnly=1");
        const json = await res.json().catch(() => null);
        if (alive && json?.ok) setUnread(json.data.unread ?? 0);
      } catch {
        // 轮询失败静默处理，下次再试
      }
    };
    void tick();
    const timer = setInterval(tick, 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  // 拉列表：g 为分组，cursor 为空即重头加载（切换分组时用）
  const load = useCallback(async (g: Group, cursor?: string) => {
    if (cursor) setMore(true);
    else setLoading(true);
    try {
      const sp = new URLSearchParams({ take: "20", group: g });
      if (cursor) sp.set("cursor", cursor);
      const res = await fetch(`/api/notifications?${sp}`);
      const json = await res.json().catch(() => null);
      if (json?.ok) {
        const list: NotificationItem[] = json.data.items ?? [];
        setItems((prev) => (cursor ? [...prev, ...list] : list));
        setNextCursor(json.data.nextCursor ?? null);
        setUnread(json.data.unread ?? 0);
      }
    } finally {
      setMore(false);
      setLoading(false);
    }
  }, []);

  async function markRead(ids?: string[]) {
    try {
      const res = await fetch("/api/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ids ? { ids } : { all: true }),
      });
      const json = await res.json().catch(() => null);
      if (json?.ok) {
        setUnread(json.data.unread ?? 0);
        setItems((prev) =>
          prev.map((n) => (ids && ids.length > 0 && !ids.includes(n.id) ? n : { ...n, readAt: n.readAt ?? new Date().toISOString() }))
        );
      }
    } catch {
      // 标记失败保留未读状态，下次展开再同步
    }
  }

  async function removeOne(id: string) {
    try {
      const res = await fetch("/api/notifications", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [id] }),
      });
      const json = await res.json().catch(() => null);
      if (json?.ok) {
        setItems((prev) => prev.filter((n) => n.id !== id));
        setUnread(json.data.unread ?? 0);
      }
    } catch {
      // 删除失败保留原状
    }
  }

  async function clearAll() {
    if (!confirm("清空全部通知？清空后不可恢复。")) return;
    try {
      const res = await fetch("/api/notifications", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      const json = await res.json().catch(() => null);
      if (json?.ok) {
        setItems([]);
        setNextCursor(null);
        setUnread(json.data.unread ?? 0);
      }
    } catch {
      // 忽略
    }
  }

  function openItem(n: NotificationItem) {
    if (!n.readAt) void markRead([n.id]);
    if (n.link) {
      setOpen(false);
      router.push(n.link);
    }
  }

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(v) => {
        setOpen(v);
        if (v) void load(group);
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label="通知"
          title="通知"
          className="relative text-stone-50 hover:bg-stone-800 hover:text-stone-50"
        >
          <Bell className="h-4 w-4" />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[0.625rem] font-medium leading-none text-white">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[22rem] p-0">
        <div className="flex items-center justify-between border-b border-border px-3 py-2">
          <span className="text-sm font-medium">通知</span>
          <button
            type="button"
            className="flex items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
            disabled={unread === 0}
            onClick={() => void markRead()}
          >
            <CheckCheck className="h-3.5 w-3.5" /> 全部已读
          </button>
        </div>
        {/* 分组筛选：只看申请 / 评论 / 删除 / 系统 */}
        <div className="flex flex-wrap items-center gap-1 border-b border-border px-2 py-1.5">
          {GROUPS.map((g) => (
            <button
              key={g.key}
              type="button"
              onClick={() => {
                setGroup(g.key);
                void load(g.key);
              }}
              className={`h-6 rounded-full px-2 text-xs transition-colors ${
                group === g.key
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              {g.label}
            </button>
          ))}
        </div>
        <div className="max-h-96 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">还没有通知</p>
          ) : (
            items.map((n) => (
              <div
                key={n.id}
                className={`group/row flex items-start gap-2 border-b border-border/60 px-3 py-2 transition-colors hover:bg-muted/60 ${
                  n.readAt ? "" : "bg-primary/[0.04]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => openItem(n)}
                  className="flex min-w-0 flex-1 items-start gap-2 text-left"
                >
                  <span className="mt-0.5 shrink-0">{iconOf(n.type)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-medium">{n.title}</span>
                      {!n.readAt && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-500" />}
                    </span>
                    {n.body && <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{n.body}</span>}
                    <span className="mt-0.5 block text-[0.625rem] text-muted-foreground/70" suppressHydrationWarning>
                      {timeAgo(n.createdAt)}
                    </span>
                  </span>
                </button>
                {/* 单条删除：鼠标悬停该行时出现 */}
                <button
                  type="button"
                  aria-label="删除这条通知"
                  title="删除这条通知"
                  onClick={() => void removeOne(n.id)}
                  className="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground/60 opacity-0 transition-opacity hover:text-destructive group-hover/row:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
          {nextCursor && !loading && (
            <button
              type="button"
              onClick={() => void load(group, nextCursor)}
              disabled={more}
              className="flex w-full items-center justify-center gap-1 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
            >
              {more ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} 加载更多
            </button>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-border px-3 py-1.5 text-[0.625rem] text-muted-foreground">
          <span>通知保留 90 天</span>
          <button
            type="button"
            className="transition-colors hover:text-destructive disabled:opacity-40"
            disabled={items.length === 0}
            onClick={() => void clearAll()}
          >
            清空
          </button>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
