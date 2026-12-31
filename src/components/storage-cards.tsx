"use client";

import { useEffect, useState } from "react";
import { HardDrive } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { R2UsageCard } from "@/components/r2-usage-card";
import { formatBytes } from "@/lib/utils";

export type StorageCardsSnapshot = {
  quota: number;
  localUsed: number;
  localCount: number;
  slots: { marker: string; label: string; used: number; count: number }[];
};

// 本地磁盘用量卡片（弹窗内）
function LocalUsageCard({ used, quota, count }: { used: number; quota: number; count: number }) {
  const pct = Math.min(100, Math.round((used / Math.max(quota, 1)) * 100));
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-medium">本地</p>
        <span className="text-xs tabular-nums text-muted-foreground">{pct}%</span>
      </div>
      <Progress value={pct} />
      <p className="mt-2 text-xs text-muted-foreground">
        已用 {formatBytes(used)} / {formatBytes(quota)} · {count} 个文件
      </p>
    </div>
  );
}

// 侧栏底部：单个「存储用量」按钮，点击弹窗查看各存储位置占用。
// 挂载后立即拉一次 + 每 10 秒轮询局部刷新；不在服务端渲染里做全表聚合——每个控制台页面都复用这层外壳。
export function StorageCards({ isAdmin }: { isAdmin: boolean }) {
  const [snap, setSnap] = useState<StorageCardsSnapshot | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/storage/usage")
        .then((r) => r.json())
        .then((json) => {
          if (alive && json.ok) setSnap(json.data as StorageCardsSnapshot);
        })
        .catch(() => {});
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 10000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  // 首次数据未到：固定高度占位，避免侧栏底部跳动
  if (!snap) return <div className="h-10 animate-pulse rounded-lg bg-muted/60" />;

  const total = snap.slots.reduce((sum, s) => sum + s.used, snap.localUsed);

  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-background/40 px-2.5 py-2 text-xs text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground"
        >
          <span className="flex items-center gap-2">
            <HardDrive className="h-3.5 w-3.5" />
            存储用量
          </span>
          <span className="tabular-nums">{formatBytes(total)}</span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>存储用量</DialogTitle>
          <DialogDescription>各存储位置的实际占用，每 10 秒自动刷新</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <LocalUsageCard used={snap.localUsed} quota={snap.quota} count={snap.localCount} />
          {snap.slots.map((s) => (
            <R2UsageCard key={s.marker} marker={s.marker} label={s.label} used={s.used} count={s.count} isAdmin={isAdmin} />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
