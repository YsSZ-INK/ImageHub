"use client";

import { Fragment, useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, FolderPlus, Trash2, X, Link2, UploadCloud, ChevronDown, ZoomIn, Play, Images, ImageOff, Copy, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { EmptyState } from "@/components/image-grid";
import { InlineRenameInput } from "@/components/image-rename";
import { LiquidBackdrop } from "@/components/liquid-glass-ui";
import { Lightbox } from "@/components/lightbox";
import { Pager } from "@/components/pager";
import { UploadDropzone } from "@/components/upload-dropzone";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useCursorPager } from "@/lib/use-cursor-pager";
import { formatBytes, thumbSrcSet, GRID_SIZES, EAGER_COUNT, videoCoverSrc } from "@/lib/utils";
import { markerLabel, markerBadgeClass } from "@/lib/markers";
import type { ImageDTO } from "@/server/image.service";

// 复制文本到剪贴板（外链 / HTML / Markdown 共用）
async function copyText(text: string, tip = "已复制") {
  await navigator.clipboard.writeText(text);
  toast.success(tip, { description: text });
}

// 外链弹窗里的一行：只读输入框 + 复制按钮
function ShareField({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium">{label}</p>
      <div className="flex gap-2">
        <Input readOnly value={value} aria-label={label} name={`share-${label}`} className="text-xs" />
        <Button variant="outline" size="sm" className="shrink-0" onClick={() => copyText(value)}>
          <Copy className="h-4 w-4" /> 复制
        </Button>
      </div>
    </div>
  );
}

// 我的图片：多选 + 批量操作（删除/移动相册/改可见性）+ 按存储位置 / 画廊进出 / 相册归属筛选
export function MyImagesClient({ albums, storages }: { albums: { id: string; name: string; ownerName?: string }[]; storages: { marker: string; label: string }[] }) {
  // 相册选项文案：管理员视角列表含所有用户的相册（默认名都叫「我的相册」），标注归属者便于区分
  const albumLabel = (a: { name: string; ownerName?: string }) => (a.ownerName ? `${a.name}（${a.ownerName}）` : a.name);
  // 存储位置筛选：空 = 全部；切换后 useCursorPager 自动回第一页重新加载
  const [storage, setStorage] = useState("");
  // 画廊筛选：in 已入画廊（公开且已过审）/ out 未入；相册筛选：none 未归类，其余为相册 id，空 = 全部
  const [gallery, setGallery] = useState("");
  const [album, setAlbum] = useState("");
  // 按年分类：空 = 全部年份；years 为当前筛选范围内可选的年份（服务端按最早/最晚照片推出）
  const [year, setYear] = useState("");
  const [years, setYears] = useState<number[]>([]);
  // 游标分页：翻页/跳页逻辑统一在 hook 内
  const { items, page, hasNext, loading, loadPage, gotoPage, totalPages, total } = useCursorPager({
    scope: "mine",
    ...(storage ? { storage } : {}),
    ...(gallery ? { gallery } : {}),
    ...(album ? { albumId: album } : {}),
    ...(year ? { year } : {}),
  });
  // 年份选项跟随当前位置 / 画廊 / 相册筛选变化重新取；选中的年份不存在时自动清空，避免筛出空列表
  useEffect(() => {
    const sp = new URLSearchParams({ scope: "mine" });
    if (storage) sp.set("storage", storage);
    if (gallery) sp.set("gallery", gallery);
    if (album) sp.set("albumId", album);
    fetch(`/api/images/years?${sp}`)
      .then((r) => r.json())
      .then((json) => {
        if (!json.ok) return;
        const list: number[] = json.data.years ?? [];
        setYears(list);
        setYear((v) => (v && !list.includes(Number(v)) ? "" : v));
      })
      .catch(() => {});
  }, [storage, gallery, album]);
  // 徽标文案：自定义槽位名优先（与筛选按钮一致），回退默认「R2 一/二/…」
  const labelOf = (m: string) => storages.find((s) => s.marker === m)?.label ?? markerLabel(m);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batching, setBatching] = useState(false);
  const [dialog, setDialog] = useState<"album" | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [albumId, setAlbumId] = useState("");
  // 灯箱预览：当前页内索引
  const [preview, setPreview] = useState<number | null>(null);
  // 灯箱跨页：在页首/页尾继续翻时先标记方向，新页数据到达后再定位到首张或末张
  const [previewEdge, setPreviewEdge] = useState<"prev" | "next" | null>(null);
  useEffect(() => {
    if (!previewEdge || items.length === 0) return;
    setPreview(previewEdge === "next" ? 0 : items.length - 1);
    setPreviewEdge(null);
  }, [items, previewEdge]);
  // 外链分享弹窗：展示加载好的原图 + 各格式复制
  const [shareFor, setShareFor] = useState<ImageDTO | null>(null);
  // 重命名弹窗：当前正在改名的图片
  const [renameFor, setRenameFor] = useState<{ id: string; filename: string } | null>(null);

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function runBatch(action: string, extra?: Record<string, unknown>) {
    if (selected.size === 0) return;
    setBatching(true);
    try {
      const res = await fetch("/api/images/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [...selected], action, ...extra }),
      });
      const json = await res.json();
      if (json.ok) {
        toast.success(`已处理 ${json.data.affected} 张图片`);
        setSelected(new Set());
        setDialog(null);
        // 列表就地刷新（ajax）；侧栏存储卡片由 10 秒轮询更新，无需整页刷新
        loadPage(page);
      } else toast.error(json.error);
    } finally {
      setBatching(false);
    }
  }

  async function batchDelete() {
    if (!confirm(`确定把选中的 ${selected.size} 张图片移入回收站？`)) return;
    await runBatch("delete");
  }

  // 跨页全选：拉取当前筛选（存储位置 / 画廊 / 相册 / 年份）下全部图片 id（含未加载页）
  async function selectAll() {
    try {
      const sp = new URLSearchParams();
      if (storage) sp.set("storage", storage);
      if (gallery) sp.set("gallery", gallery);
      if (album) sp.set("albumId", album);
      if (year) sp.set("year", year);
      const res = await fetch(`/api/images/ids${sp.size ? `?${sp}` : ""}`);
      const json = await res.json();
      if (json.ok) {
        setSelected(new Set<string>(json.data.ids));
        toast.success(`已选中全部 ${json.data.ids.length} 张（含未加载页）`);
      } else toast.error(json.error);
    } catch {
      toast.error("网络错误，请稍后再试");
    }
  }

  // 进入/移出公共画廊：改为选中后点按钮批量操作（进入 = 设为公开，审核通过后进画廊）
  async function batchGallery(toPublic: boolean) {
    if (selected.size === 0) return;
    await runBatch("visibility", { visibility: toPublic ? "PUBLIC" : "PRIVATE" });
  }

  // 全选/取消全选合一：选中数达到当前筛选总数即视为已全选，按钮在两种状态间切换
  const allPicked = selected.size > 0 && total != null && selected.size >= total;
  // 按年分类：当前页出现多个年份时才插年份标题（只看某一年时无需重复提示）
  const showYearHeaders = !year && new Set(items.map((i) => new Date(i.createdAt).getFullYear())).size > 1;

  return (
    <div className="flex min-h-[calc(100vh-6rem)] flex-col space-y-4">
      {/* 筛选行：位置 / 画廊 两组分段胶囊 + 相册下拉；每组只占一个圆角容器，比一排描边按钮更紧凑 */}
      <div className="workspace-toolbar flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <LiquidBackdrop className="lg-toolbar" cornerRadius={18} displacementScale={22} blurAmount={0.24} saturation={155} aberrationIntensity={1.3} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="workspace-toolbar-label"><span className="workspace-toolbar-dot" />图片筛选</div>
          {[
            {
              title: "位置",
              value: storage,
              set: setStorage,
              options: [{ v: "", t: "全部", tip: "不限存储位置" }].concat(
                storages.map((s) => ({ v: s.marker, t: s.label, tip: `只看存放在「${s.label}」的图片` }))
              ),
            },
            {
              title: "画廊",
              value: gallery,
              set: setGallery,
              options: [
                { v: "", t: "全部", tip: "不按画廊状态筛选" },
                { v: "in", t: "已入", tip: "公开且已通过审核的图片" },
                { v: "out", t: "未入", tip: "未进入公共画廊的图片（含审核中 / 私有 / 友链）" },
              ],
            },
          ].map((group) => (
            <div key={group.title} className="flex items-center gap-1.5">
              <span className="text-xs text-muted-foreground">{group.title}</span>
              <div className="flex items-center gap-0.5 rounded-full border border-border/70 bg-background/50 p-0.5">
                {group.options.map((o) => (
                  <button
                    key={o.v}
                    onClick={() => group.set(o.v)}
                    title={o.tip}
                    className={`h-7 rounded-full px-2.5 text-xs transition-colors ${
                      group.value === o.v
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    {o.t}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Select id="filter-year" name="year" value={year} onChange={(e) => setYear(e.target.value)} className="h-8 w-28 text-xs" title="按年份筛选">
            <option value="">全部年份</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
          </Select>
          <Select id="filter-album" name="album" value={album} onChange={(e) => setAlbum(e.target.value)} className="h-8 w-40 text-xs">
            <option value="">全部相册</option>
            {albums.map((a) => (
              <option key={a.id} value={a.id}>
                {albumLabel(a)}
              </option>
            ))}
            <option value="none">未归类</option>
          </Select>
          <Button size="sm" className="h-8 shrink-0 text-xs" onClick={() => setUploadOpen(true)}>
            <UploadCloud className="h-4 w-4" /> 上传图片 / 视频
          </Button>
        </div>
      </div>
      {items.length === 0 && !loading ? (
        // 空状态不再放第二个上传按钮：右上角工具栏的「上传图片 / 视频」一直可用
        <EmptyState title={storage ? `${labelOf(storage)}还没有图片` : "还没有图片"} description={storage ? "换个位置看看，或上传新图片" : "去上传你的第一张图片吧"} />
      ) : (
        <>
          {/* 选中与批量操作合成一条：默认只有勾选 / 全选，选中后才展开批量按钮 */}
          <div className="workspace-batch-bar flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-muted/40 px-2 py-1.5">
            <LiquidBackdrop cornerRadius={14} displacementScale={16} blurAmount={0.2} saturation={155} aberrationIntensity={1.1} />
            {/* 选中本页开关 + 已选计数合并为一个控件：勾选即选中本页，文字实时显示已选张数 */}
            <label className="flex cursor-pointer items-center gap-2 px-1 text-xs text-muted-foreground" title="勾选选中本页全部图片，取消勾选清除本页选中">
              <input
                type="checkbox"
                name="select-all"
                className="h-3.5 w-3.5"
                checked={items.length > 0 && items.every((i) => selected.has(i.id))}
                onChange={(e) => {
                  if (e.target.checked) {
                    setSelected(new Set([...selected, ...items.map((i) => i.id)]));
                  } else {
                    const next = new Set(selected);
                    items.forEach((i) => next.delete(i.id));
                    setSelected(next);
                  }
                }}
              />
              已选 {selected.size} 张
            </label>
            {/* 全选/取消全选切换按钮：未全选时点击拉取当前筛选下全部图片 id（含未加载页），已全选时点击清空 */}
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              disabled={batching}
              onClick={() => (allPicked ? setSelected(new Set()) : selectAll())}
              title={allPicked ? "取消全部选中" : "选中当前筛选下的所有图片（含未加载页）"}
            >
              {allPicked ? "取消全选" : "全选"}
            </Button>
            <span className="mx-0.5 h-4 w-px bg-border" />
            <span className="px-1 text-xs text-muted-foreground">批量操作</span>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              disabled={batching || selected.size === 0}
              onClick={() => batchGallery(true)}
              title="把选中图片设为公开（审核通过后进入公共画廊）"
            >
              <Images className="h-4 w-4" /> 进入画廊
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              disabled={batching || selected.size === 0}
              onClick={() => batchGallery(false)}
              title="把选中图片设为私有，从公共画廊移出"
            >
              <ImageOff className="h-4 w-4" /> 移出画廊
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              disabled={batching || selected.size === 0}
              onClick={() => setDialog("album")}
            >
              <FolderPlus className="h-4 w-4" /> 移动相册
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" className="h-8 text-xs" disabled={batching || selected.size === 0}>
                  设置可见性 <ChevronDown className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={() => runBatch("visibility", { visibility: "PUBLIC" })}>
                  公开（所有人可见）
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => runBatch("visibility", { visibility: "UNLISTED" })}>
                  友链（登录任意账户即可看）
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => runBatch("visibility", { visibility: "PRIVATE" })}>
                  私有（仅自己 · 不提供外链）
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              size="sm"
              variant="destructive"
              className="h-8 text-xs"
              disabled={batching || selected.size === 0}
              onClick={batchDelete}
            >
              <Trash2 className="h-4 w-4" /> 删除
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto h-8 text-xs"
              disabled={batching || selected.size === 0}
              onClick={() => setSelected(new Set())}
            >
              <X className="h-3.5 w-3.5" /> 取消选择
            </Button>
          </div>

          {/* 带复选框的网格（同一页出现多个年份时按年份分段） */}
          <div className="workspace-image-grid grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            {items.map((img, idx) => {
              const y = new Date(img.createdAt).getFullYear();
              const firstOfYear = idx === 0 || new Date(items[idx - 1].createdAt).getFullYear() !== y;
              return (
                <Fragment key={img.id}>
                  {firstOfYear && showYearHeaders && (
                    <div className="col-span-full flex items-center gap-2 pt-1">
                      <span className="text-sm font-semibold">{y} 年</span>
                      <span className="text-xs text-muted-foreground">
                        {items.filter((i) => new Date(i.createdAt).getFullYear() === y).length} 张
                      </span>
                      <span className="h-px flex-1 bg-border" />
                    </div>
                  )}
                  <div data-reveal-item data-preview-id={img.id} className="workspace-image-card group relative overflow-hidden rounded-lg border border-border">
                <LiquidBackdrop cornerRadius={18} displacementScale={14} blurAmount={0.18} saturation={155} aberrationIntensity={1} />
                <div className="relative">
                {img.kind === "video" ? (
                  <video
                    src={videoCoverSrc(img.rawUrl)}
                    preload="metadata"
                    muted
                    playsInline
                    className="aspect-square w-full cursor-pointer bg-muted object-cover"
                    onClick={() => toggle(img.id)}
                  />
                ) : (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={img.thumbUrl}
                    srcSet={thumbSrcSet(img.thumbUrl)}
                    sizes={GRID_SIZES}
                    alt={img.filename}
                    loading={idx < EAGER_COUNT ? "eager" : "lazy"}
                    decoding="async"
                    className="aspect-square w-full cursor-pointer bg-muted object-cover"
                    onClick={() => toggle(img.id)}
                  />
                )}
                {/* 正中按钮：视频为常驻播放键（不随鼠标出现消失），图片为 hover 放大键；点击进灯箱，不触发选中 */}
                <button
                  type="button"
                  aria-label={img.kind === "video" ? "播放" : "放大查看"}
                  title={img.kind === "video" ? "播放" : "放大查看"}
                  className={`absolute inset-0 m-auto flex items-center justify-center rounded-full text-white hover:bg-black/80 ${
                    img.kind === "video"
                      ? "h-12 w-12 bg-black/50"
                      : "h-10 w-10 bg-black/60 opacity-0 transition-opacity group-hover:opacity-100"
                  }`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPreview(idx);
                  }}
                >
                  {img.kind === "video" ? (
                    <Play className="h-6 w-6 fill-white/90 text-white/90 drop-shadow-md" />
                  ) : (
                    <ZoomIn className="h-5 w-5" />
                  )}
                </button>
                {/* 勾选按钮：未选中任何图片时 hover 才显示；本卡片已选中或页面有选中时常驻 */}
                <label
                  className={`absolute left-2 top-2 cursor-pointer transition-opacity ${
                    selected.has(img.id) || selected.size > 0 ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                  }`}
                >
                  <input
                    type="checkbox"
                    name={`pick-${img.id}`}
                    className="h-4 w-4 accent-current"
                    checked={selected.has(img.id)}
                    onChange={() => toggle(img.id)}
                  />
                </label>
                {/* 重命名按钮：hover 显示在右上角，不触发选中 */}
                <button
                  type="button"
                  aria-label="重命名"
                  title="重命名"
                  className="absolute right-2 top-2 rounded-md bg-black/60 p-1.5 text-white opacity-0 transition-opacity hover:bg-black/80 group-hover:opacity-100"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRenameFor(img);
                  }}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                </div>
                {/* 图片下方信息条：文件名独占一行，五枚胶囊等宽均分（外链 / 存储位置 / 画廊 / 可见性 / 大小） */}
              <div className="workspace-image-meta grid w-full grid-cols-5 gap-0.5 border-t bg-muted/50 px-1.5 py-1">
                {renameFor?.id === img.id ? (
                  <InlineRenameInput
                    variant="inline"
                    image={renameFor}
                    onDone={(saved) => {
                      setRenameFor(null);
                      if (saved) loadPage(page);
                    }}
                  />
                ) : (
                  <p className="workspace-image-name" title={img.filename}>{img.filename}</p>
                )}
                <Button
                  variant="outline"
                  className="inline-flex h-4 w-full items-center justify-center gap-0.5 rounded px-0.5 text-[0.625rem] leading-none"
                  title="外链分享：查看原图并复制链接 / 嵌入代码"
                  onClick={(e) => {
                    e.stopPropagation();
                    // 私有图片外链对他人无效：点击时提醒先去改可见性
                    if (img.visibility === "PRIVATE") {
                      toast.warning("该图片为私有：外链目前只有你自己能打开", {
                        description: "如需对外分享，请先把可见性设为「公开」。",
                      });
                    }
                    setShareFor(img);
                  }}
                >
                  <Link2 className="h-2.5 w-2.5" /> 外链
                </Button>
                <span
                  className={`inline-flex h-4 w-full items-center justify-center truncate rounded px-0.5 text-[0.625rem] leading-none font-medium ${markerBadgeClass(img.storage)}`}
                  title="存储位置"
                >
                  {labelOf(img.storage)}
                </span>
                {/* 画廊状态：已入画廊（公开且已过审）显示绿色，否则灰色 */}
                {img.status === "PUBLISHED" && img.visibility === "PUBLIC" ? (
                  <span
                    className="inline-flex h-4 w-full items-center justify-center rounded bg-green-500/15 px-0.5 text-[0.625rem] leading-none font-medium text-green-600"
                    title="已进入公共画廊"
                  >
                    画廊
                  </span>
                ) : (
                  <span
                    className="inline-flex h-4 w-full items-center justify-center rounded bg-slate-500/15 px-0.5 text-[0.625rem] leading-none font-medium text-slate-600 dark:text-slate-400"
                    title={img.status === "PENDING" ? "审核通过后才能进入公共画廊" : "未进入公共画廊（选中后点「进入画廊」）"}
                  >
                    未入
                  </span>
                )}
                {/* 可见性（原图片右下角徽标移入信息条）：审核中优先显示，其余按可见性着色 */}
                {img.status === "PENDING" ? (
                  <span
                    className="inline-flex h-4 w-full items-center justify-center rounded bg-amber-500/15 px-0.5 text-[0.625rem] leading-none font-medium text-amber-600"
                    title="等待管理员审核"
                  >
                    审核中
                  </span>
                ) : img.visibility === "PUBLIC" ? (
                  <span
                    className="inline-flex h-4 w-full items-center justify-center rounded bg-blue-500/15 px-0.5 text-[0.625rem] leading-none font-medium text-blue-600"
                    title="公开（所有人可见）"
                  >
                    公开
                  </span>
                ) : img.visibility === "UNLISTED" ? (
                  <span
                    className="inline-flex h-4 w-full items-center justify-center rounded bg-purple-500/15 px-0.5 text-[0.625rem] leading-none font-medium text-purple-600"
                    title="友链（登录任意账户即可访问，不进入公共画廊）"
                  >
                    友链
                  </span>
                ) : (
                  <span
                    className="inline-flex h-4 w-full items-center justify-center rounded bg-orange-500/15 px-0.5 text-[0.625rem] leading-none font-medium text-orange-600"
                    title="私有（仅自己可见）"
                  >
                    私有
                  </span>
                )}
                {/* 文件大小：与其他格相同的方块胶囊样式 */}
                <span
                  className="inline-flex h-4 w-full items-center justify-center rounded bg-teal-500/15 px-0.5 text-[0.625rem] leading-none tabular-nums text-teal-600 dark:text-teal-400"
                  title="文件大小"
                >
                  {formatBytes(img.size)}
                </span>
              </div>
            </div>
                </Fragment>
              );
            })}
          </div>

          {/* 翻页：贴底显示（支持输入页码跳转，显示总页数）；总张数排在「下一页」右侧同一行 */}
          <div className="mt-auto">
            <Pager
              page={page}
              hasNext={hasNext}
              totalPages={totalPages}
              disabled={loading}
              onGo={gotoPage}
              summary={`共 ${total ?? items.length} 张图片`}
            />
          </div>
        </>
      )}

      {/* 上传弹窗：整批结束后刷新列表 */}
      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>上传图片</DialogTitle>
          </DialogHeader>
          <UploadDropzone albums={albums} onSettled={() => loadPage(1)} />
        </DialogContent>
      </Dialog>

      {/* 移动相册弹窗 */}
      <Dialog open={dialog !== null} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>移动到相册</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Select name="target-album" value={albumId} onChange={(e) => setAlbumId(e.target.value)}>
              <option value="">选择相册…</option>
              {albums.map((a) => (
                <option key={a.id} value={a.id}>
                  {albumLabel(a)}
                </option>
              ))}
              <option value="none">移出相册（清空归属）</option>
            </Select>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDialog(null)}>
                取消
              </Button>
              <Button
                disabled={batching || !albumId}
                onClick={() => runBatch("album", { albumId: albumId === "none" ? null : albumId })}
              >
                {batching ? <Loader2 className="animate-spin" /> : null} 确定
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      {/* 外链分享弹窗：加载好的原图 + 直接链接 / 嵌入 HTML / Markdown 一键复制 */}
      {/* onOpenAutoFocus 阻止弹窗自动聚焦第一个输入框（否则直接链接一打开就带焦点高亮，像被选中） */}
      <Dialog open={!!shareFor} onOpenChange={(o) => !o && setShareFor(null)}>
        <DialogContent className="max-w-lg" onOpenAutoFocus={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>外链分享</DialogTitle>
          </DialogHeader>
          {shareFor && (() => {
            const abs = `${window.location.origin}/api/images/${shareFor.id}/raw`;
            const hint =
              shareFor.visibility === "PUBLIC" && shareFor.status === "PUBLISHED"
                ? "该图片已公开：任何人拿到链接即可访问。"
                : shareFor.visibility === "UNLISTED" && shareFor.status === "PUBLISHED"
                  ? "该图片「友链」：登录任意账户后即可访问，未登录访客无法打开，不进入公共画廊。"
                  : "该图片尚未公开（私有或审核中）：外链目前仅自己与管理员可访问，设为公开后对其他人生效。";
            return (
              <div className="space-y-4">
                <div className="flex max-h-80 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/40">
                  {shareFor.kind === "video" ? (
                    <video src={shareFor.rawUrl} controls playsInline className="max-h-80 w-full bg-black/90" />
                  ) : (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={shareFor.rawUrl} alt={shareFor.filename} className="max-h-80 w-full object-contain" />
                  )}
                </div>
                <p className="text-xs text-muted-foreground">{hint}</p>
                <ShareField label="直接链接" value={abs} />
                <ShareField label="嵌入 HTML" value={`<img src="${abs}" alt="${shareFor.filename}" />`} />
                <ShareField label="Markdown" value={`![${shareFor.filename}](${abs})`} />
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>
      {/* 灯箱放大查看（当前页内可左右切换，ESC 关闭） */}
      {preview !== null && (
        <Lightbox
          images={items}
          index={preview}
          onClose={() => setPreview(null)}
          onNavigate={setPreview}
          canRotate
          onRotated={() => loadPage(page)}
          total={total}
          offset={(page - 1) * 24}
          hasPrevPage={page > 1}
          hasNextPage={hasNext}
          onPageEdge={(dir) => {
            setPreviewEdge(dir);
            void gotoPage(dir === "next" ? page + 1 : page - 1);
          }}
        />
      )}
    </div>
  );
}
