"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { FolderInput, Loader2, Play, ZoomIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { Lightbox } from "@/components/lightbox";
import { formatBytes, videoCoverSrc } from "@/lib/utils";
import { markerLabel, markerBadgeClass } from "@/lib/markers";
import type { MigrationPace, MigrationStatus } from "@/server/migration.service";
import type { ImageDTO } from "@/server/image.service";

export type MarkerOpt = { marker: string; label: string };

type MItem = {
  id: string;
  filename: string;
  size: number;
  storage: string;
  mimeType: string;
  createdAt: string;
  thumbUrl: string;
  rawUrl: string;
  kind: "image" | "video";
};

const selectCls =
  "h-10 rounded-md border border-border bg-background/60 px-3 text-sm shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

// 存储迁移管理：选方向 → 逐张勾选（带存储徽标，看清到底迁哪些）→ 发起 → 进度
export function MigrateClient({ markers, initialStatus }: { markers: MarkerOpt[]; initialStatus: MigrationStatus }) {
  const firstMarker = markers[0]?.marker ?? "local";
  const [from, setFrom] = useState(firstMarker);
  // 目标位置默认取一个与源不同的位置；只有一个位置时为空，页面会提示先配置存储桶
  const [to, setTo] = useState(markers.find((m) => m.marker !== firstMarker)?.marker ?? "");
  const [items, setItems] = useState<MItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [loading, setLoading] = useState(true);
  // 跨页保存勾选（id → 条目），翻页不丢
  const [checked, setChecked] = useState<Map<string, MItem>>(new Map());
  const [migrateAll, setMigrateAll] = useState(false); // 勾上表示迁移该位置全部图片
  // 迁移节奏：小核 VPS 上默认慢速（每张间隔 0.5 秒），避免迁移把整机 CPU/磁盘打满
  const [pace, setPace] = useState<MigrationPace>("slow");
  const [status, setStatus] = useState<MigrationStatus>(initialStatus);
  const [starting, setStarting] = useState(false);
  // 灯箱预览：与「我的图片」一致，视频可直接播放、图片可放大查看
  const [preview, setPreview] = useState<number | null>(null);
  const fromRef = useRef(from);

  // 迁移列表条目转为灯箱所需的图片结构（迁移页不展示审核/可见性，这里给默认值）
  const previewItems: ImageDTO[] = items.map((i) => ({
    id: i.id,
    filename: i.filename,
    width: 0,
    height: 0,
    size: i.size,
    mimeType: i.mimeType,
    kind: i.kind,
    visibility: "PUBLIC",
    status: "PUBLISHED",
    createdAt: new Date(i.createdAt),
    blurhash: null,
    albumId: null,
    storage: i.storage,
    version: 0,
    thumbUrl: `${i.thumbUrl}?v=0`,
    rawUrl: `${i.rawUrl}?v=0`,
    ownerId: "",
    originalUrl: `${i.rawUrl}?v=0`,
  }));

  // 位置显示名以服务端下发的 markers 为准（R2 / OSS / COS / S3 各用自己的类型名），查不到才退回通用标记名
  const labelOf = (m: string) => markers.find((x) => x.marker === m)?.label ?? markerLabel(m);
  const fromLabel = labelOf(from);
  const toLabel = labelOf(to);

  const load = useCallback(async (p: number, marker: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/storage/migrate/list?marker=${encodeURIComponent(marker)}&page=${p}`);
      const json = await res.json();
      if (json.ok) {
        setItems(json.data.items as MItem[]);
        setTotal(json.data.total);
        setPage(json.data.page);
        setPageCount(json.data.pageCount);
      } else toast.error(json.error);
    } finally {
      setLoading(false);
    }
  }, []);

  // 源位置变化 → 重新加载列表（与目标位置是否相同无关，避免只有一个存储位置时一直「加载中」）
  useEffect(() => {
    fromRef.current = from;
    if (from) void load(1, from);
  }, [from, load]);

  // 迁移进行中每 2 秒轮询进度；结束后刷新列表
  useEffect(() => {
    if (!status.running) return;
    const t = setInterval(() => {
      fetch("/api/admin/storage/migrate")
        .then((r) => r.json())
        .then((json) => {
          if (!json.ok) return;
          const next = json.data as MigrationStatus;
          setStatus(next);
          if (!next.running) {
            toast.success(`迁移完成：成功 ${next.done - next.failed}，失败 ${next.failed}`);
            void load(1, fromRef.current);
          }
        })
        .catch(() => {});
    }, 2000);
    return () => clearInterval(t);
  }, [status.running, load]);

  function toggle(id: string, item: MItem) {
    setChecked((prev) => {
      const next = new Map(prev);
      if (next.has(id)) next.delete(id);
      else next.set(id, item);
      return next;
    });
  }

  const allPageChecked = items.length > 0 && items.every((i) => checked.has(i.id));
  function toggleAllPage() {
    setChecked((prev) => {
      const next = new Map(prev);
      if (allPageChecked) for (const i of items) next.delete(i.id);
      else for (const i of items) next.set(i.id, i);
      return next;
    });
  }

  async function start() {
    if (!to) {
      toast.error("没有可用的目标存储位置，请先在站点设置中配置存储桶");
      return;
    }
    if (from === to) {
      toast.error("源位置与目标位置相同");
      return;
    }
    if (!migrateAll && checked.size === 0) {
      toast.error("请先勾选要迁移的图片，或勾选「迁移全部」");
      return;
    }
    const count = migrateAll ? total : checked.size;
    const ok = window.confirm(
      `把 ${migrateAll ? "该位置全部" : ""} ${count} 张图片从「${fromLabel}」复制到「${toLabel}」？\n\n` +
        `完成后会删除源位置的文件；迁移期间请勿上传或删除图片。`
    );
    if (!ok) return;
    setStarting(true);
    try {
      const res = await fetch("/api/admin/storage/migrate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from, to, pace, ...(migrateAll ? {} : { ids: [...checked.keys()] }) }),
      });
      const json = await res.json();
      if (json.ok) {
        toast.success(`迁移 ${fromLabel} → ${toLabel} 已开始`);
        setChecked(new Map());
        setMigrateAll(false);
        const st = await fetch("/api/admin/storage/migrate").then((r) => r.json());
        if (st.ok) setStatus(st.data as MigrationStatus);
      } else toast.error(json.error);
    } finally {
      setStarting(false);
    }
  }

  const running = status.running;

  return (
    <div className="space-y-4">
      {/* 方向与选择 */}
      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="flex flex-wrap items-center gap-3">
            <FolderInput className="h-5 w-5 text-muted-foreground" />
            <div className="flex items-center gap-2">
              <Label htmlFor="migrate-from" className="text-sm text-muted-foreground">从</Label>
              <select id="migrate-from" name="from" className={selectCls} value={from} onChange={(e) => {
                const next = e.target.value;
                setFrom(next);
                // 目标与新的源相同就自动换成另一个可用位置
                if (to === next) setTo(markers.find((m) => m.marker !== next)?.marker ?? "");
                setChecked(new Map());
                setMigrateAll(false);
              }}>
                {markers.map((m) => (
                  <option key={m.marker} value={m.marker}>{m.label}</option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <Label htmlFor="migrate-to" className="text-sm text-muted-foreground">到</Label>
              <select id="migrate-to" name="to" className={selectCls} value={to} onChange={(e) => setTo(e.target.value)} disabled={markers.length < 2}>
                {markers.length < 2 && <option value="">暂无可迁移位置</option>}
                {markers.map((m) => (
                  <option key={m.marker} value={m.marker}>{m.label}</option>
                ))}
              </select>
            </div>
            <span className="text-sm text-muted-foreground">
              该位置共 <b className="text-foreground">{total}</b> 张图片，逐张勾选要迁移的文件
            </span>
          </div>
          {markers.length < 2 && (
            <p className="text-xs text-amber-600">
              当前只有一个可用存储位置，无法迁移。请先在「站点设置」中配置并保存存储桶（R2 / S3 兼容存储）后再回来操作。
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            迁移 = 复制到目标 → 更新记录 → 删除源位置文件。本地上传只进当前默认存储；
            本地已有照片<strong>不会</strong>自动上传到存储桶，只有在这里手动迁移才会。
            徽标：<span className={`mx-1 rounded px-1.5 py-0.5 text-xs ${markerBadgeClass("local")}`}>本地</span>
            表示本地磁盘，<span className={`mx-1 rounded px-1.5 py-0.5 text-xs ${markerBadgeClass("r2:0")}`}>R2</span>
            表示存储桶。
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={allPageChecked && items.length > 0} onCheckedChange={toggleAllPage} disabled={loading || items.length === 0} />
              全选本页（{items.length} 张）
            </label>
            {checked.size > 0 && (
              <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => setChecked(new Map())}>
                清空勾选（{checked.size}）
              </Button>
            )}
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={migrateAll} onCheckedChange={(v) => setMigrateAll(v === true)} />
              迁移该位置全部 {total} 张（不限勾选）
            </label>
            <label className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">速度</span>
              <select id="migrate-pace" name="pace" className={selectCls} value={pace} onChange={(e) => setPace(e.target.value as MigrationPace)} disabled={running}>
                <option value="slow">慢速 · 每张间隔 0.5 秒（推荐）</option>
                <option value="gentle">极慢 · 每张间隔 1.5 秒</option>
                <option value="fast">标准 · 不间隔</option>
              </select>
            </label>
            <Button onClick={start} disabled={starting || running || !to || from === to} className="ml-auto">
              {starting ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
              发起迁移{migrateAll ? `（全部 ${total} 张）` : checked.size > 0 ? `（已选 ${checked.size} 张）` : ""}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 迁移进度 */}
      {(running || status.finishedAt) && (
        <Card>
          <CardContent className="space-y-2 pt-6">
            <div className="flex items-center justify-between text-sm">
              <span>
                {running ? "迁移进行中：" : "上次迁移："}
                {status.direction?.split(">").map(labelOf).join(" → ")}
              </span>
              <span className="text-muted-foreground">
                {status.done}/{status.total}{status.failed > 0 ? ` · 失败 ${status.failed}` : ""}
              </span>
            </div>
            <Progress value={status.total > 0 ? (status.done / status.total) * 100 : 0} />
            {status.running && status.paceMs > 0 && (
              <p className="text-xs text-muted-foreground">
                {status.pace === "gentle" ? "极慢" : "慢速"}模式：每张之间间隔 {status.paceMs / 1000} 秒，迁移期间站点可正常访问
              </p>
            )}
            {status.errors.length > 0 && (
              <div className="max-h-32 space-y-1 overflow-y-auto rounded-md bg-destructive/10 p-2 text-xs text-destructive">
                {status.errors.map((e, i) => (
                  <p key={i} className="break-all">{e}</p>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* 图片列表（带存储徽标） */}
      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> 加载中…
            </div>
          ) : items.length === 0 ? (
            <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
              该位置没有图片
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {items.map((img, idx) => {
                  const isChecked = checked.has(img.id);
                  return (
                    <div
                      key={img.id}
                      className={`group relative overflow-hidden rounded-lg border transition-colors ${
                        isChecked ? "border-primary ring-2 ring-primary/30" : "border-foreground/10 hover:border-foreground/25"
                      }`}
                    >
                      {/* 点击封面直接查看/播放；勾选只用下方复选框，避免点图变成选中而不是查看 */}
                      <div
                        className="relative h-28 cursor-pointer bg-muted/40"
                        onClick={() => setPreview(idx)}
                      >
                        {img.kind === "video" ? (
                          // 视频用原文件首帧当封面（与「我的图片」一致，手机端也能渲染）
                          <video
                            src={videoCoverSrc(img.rawUrl)}
                            preload="metadata"
                            muted
                            playsInline
                            className="pointer-events-none h-full w-full object-cover"
                          />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={img.thumbUrl}
                            alt={img.filename}
                            width={400}
                            height={400}
                            className="pointer-events-none h-full w-full object-cover"
                            loading="lazy"
                          />
                        )}
                        {/* 正中按钮：视频常驻播放键，图片 hover 放大键（点击区域已覆盖整张封面） */}
                        <span
                          aria-hidden
                          className={`pointer-events-none absolute inset-0 m-auto flex items-center justify-center rounded-full text-white ${
                            img.kind === "video"
                              ? "h-10 w-10 bg-black/50"
                              : "h-9 w-9 bg-black/60 opacity-0 transition-opacity group-hover:opacity-100"
                          }`}
                        >
                          {img.kind === "video" ? (
                            <Play className="h-5 w-5 fill-white/90 text-white/90 drop-shadow-md" />
                          ) : (
                            <ZoomIn className="h-4 w-4" />
                          )}
                        </span>
                        <span className={`absolute left-1.5 top-1.5 rounded px-1.5 py-0.5 text-[0.6875rem] font-medium ${markerBadgeClass(img.storage)}`}>
                          {labelOf(img.storage)}
                        </span>
                        <span className="absolute right-1.5 top-1.5 rounded bg-background/80 px-1.5 py-0.5 text-[0.6875rem] tabular-nums">
                          {formatBytes(img.size)}
                        </span>
                        {img.kind === "video" && (
                          <span className="pointer-events-none absolute bottom-1.5 left-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[0.6875rem] font-medium text-white">
                            视频
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 p-2">
                        <Checkbox checked={isChecked} onCheckedChange={() => toggle(img.id, img)} />
                        <span className="truncate text-xs" title={img.filename}>{img.filename}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="mt-4 flex items-center justify-center gap-3 text-sm text-muted-foreground">
                <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => void load(page - 1, from)}>
                  上一页
                </Button>
                <span>第</span>
                <Input
                  name="page"
                  aria-label="页码"
                  className="h-8 w-16 px-2 text-center text-sm tabular-nums"
                  defaultValue={page}
                  key={`${from}-${page}`}
                  inputMode="numeric"
                  onBlur={(e) => {
                    const t = Math.min(Math.max(Number(e.target.value) || 1, 1), pageCount);
                    e.target.value = String(t);
                    if (t !== page) void load(t, from);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  }}
                />
                <span>/</span>
                <span>{pageCount} 页</span>
                <Button variant="outline" size="sm" disabled={page >= pageCount || loading} onClick={() => void load(page + 1, from)}>
                  下一页
                </Button>
                {/* 总数排在「下一页」右侧，页码写成「第 X / N 页」 */}
                <span className="whitespace-nowrap">共 {total} 张</span>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* 灯箱查看/播放：当前页内左右切换，视频直接播放 */}
      {preview !== null && (
        <Lightbox
          images={previewItems}
          index={preview}
          onClose={() => setPreview(null)}
          onNavigate={setPreview}
        />
      )}
    </div>
  );
}
