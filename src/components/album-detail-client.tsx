"use client";

import { Fragment, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Loader2, FolderMinus, FolderPlus, Trash2, X, Pencil, Image as ImageIcon, ChevronLeft, ChevronDown, Images, ImageOff, Play, ZoomIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { AlbumFormDialog } from "@/components/album-form-dialog";
import { EmptyState } from "@/components/image-grid";
import { VisibilityBadge } from "@/components/image-actions";
import { InlineRenameInput } from "@/components/image-rename";
import { Lightbox } from "@/components/lightbox";
import { Pager } from "@/components/pager";
import { useCursorPager } from "@/lib/use-cursor-pager";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { shortDate, videoCoverSrc } from "@/lib/utils";
import type { ImageDTO } from "@/server/image.service";

type AlbumInfo = {
  id: string;
  name: string;
  description: string | null;
  visibility: string;
  coverImageId: string | null;
  imageCount: number;
  ownerName?: string;
};

// 相册详情（拥有者）：批量移出相册/设为封面/进入或移出画廊/改可见性/移动相册/删除 + 编辑相册
export function AlbumDetailClient({
  album: initialAlbum,
  initialItems,
  initialCursor,
  initialTotal,
  showUploader,
}: {
  album: AlbumInfo;
  initialItems: ImageDTO[];
  initialCursor: string | null;
  initialTotal?: number;
  showUploader?: boolean;
}) {
  const [album, setAlbum] = useState(initialAlbum);
  // 按年分类：空 = 全部年份；years 取自当前相册里照片的年份（服务端按最早/最晚推出）
  const [year, setYear] = useState("");
  const [years, setYears] = useState<number[]>([]);
  // 与「我的图片」一致：游标翻页（上一页/下一页/跳页），首屏用服务端已渲染的数据
  const { items, page, hasNext, loading, loadPage, gotoPage, totalPages, total } = useCursorPager(
    { scope: "album", albumId: album.id, ...(year ? { year } : {}) },
    { initialItems, initialCursor, initialTotal }
  );
  useEffect(() => {
    fetch(`/api/images/years?scope=album&albumId=${album.id}`)
      .then((r) => r.json())
      .then((json) => {
        if (json.ok) setYears(json.data.years ?? []);
      })
      .catch(() => {});
  }, [album.id]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batching, setBatching] = useState(false);
  // 灯箱预览：当前页内索引
  const [preview, setPreview] = useState<number | null>(null);
  // 灯箱跨页：在页首/页尾继续翻时先标记方向，新页数据到达后再定位到首张或末张
  const [previewEdge, setPreviewEdge] = useState<"prev" | "next" | null>(null);
  useEffect(() => {
    if (!previewEdge || items.length === 0) return;
    setPreview(previewEdge === "next" ? 0 : items.length - 1);
    setPreviewEdge(null);
  }, [items, previewEdge]);
  const [editOpen, setEditOpen] = useState(false);
  // 移动相册弹窗：目标相册列表懒加载（排除当前相册）
  const [moveOpen, setMoveOpen] = useState(false);
  const [albums, setAlbums] = useState<{ id: string; name: string }[]>([]);
  const [targetAlbum, setTargetAlbum] = useState("");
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
        // 就地刷新当前页（ajax），不整页 reload
        loadPage(page);
      } else toast.error(json.error);
    } finally {
      setBatching(false);
    }
  }

  async function batchRemove() {
    await runBatch("album", { albumId: null });
  }

  // 进入/移出公共画廊（进入 = 设为公开，审核通过后进画廊）
  async function setGallery(toPublic: boolean) {
    await runBatch("visibility", { visibility: toPublic ? "PUBLIC" : "PRIVATE" });
  }

  // 打开移动相册弹窗时拉取相册列表（排除当前相册）
  async function openMove() {
    setTargetAlbum("");
    setMoveOpen(true);
    try {
      const res = await fetch("/api/albums");
      const json = await res.json();
      if (json.ok) setAlbums((json.data as { id: string; name: string }[]).filter((a) => a.id !== album.id));
    } catch {
      // 打开失败也能手动取消
    }
  }

  async function moveToAlbum() {
    if (!targetAlbum) return;
    await runBatch("album", { albumId: targetAlbum });
    setMoveOpen(false);
  }

  async function removeOne(imgId: string) {
    setBatching(true);
    try {
      const res = await fetch("/api/images/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [imgId], action: "album", albumId: null }),
      });
      const json = await res.json();
      if (json.ok) {
        toast.success("已移出相册");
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

  async function setCover(imgId: string) {
    if (imgId === album.coverImageId) return;
    setBatching(true);
    try {
      const res = await fetch(`/api/albums/${album.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ coverImageId: imgId }),
      });
      const json = await res.json();
      if (json.ok) {
        toast.success("已设为封面");
        setAlbum((a) => ({ ...a, coverImageId: imgId }));
      } else toast.error(json.error);
    } finally {
      setBatching(false);
    }
  }

  const coverId = album.coverImageId;
  // 按年分类：当前页出现多个年份时才插年份标题（只看某一年时无需重复提示）
  const showYearHeaders = !year && new Set(items.map((i) => new Date(i.createdAt).getFullYear())).size > 1;

  return (
    <div className="space-y-4">
      {/* 相册头部：返回靠左、编辑靠右，标题信息在下方 */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Button asChild variant="outline" size="sm" className="-ml-2 h-8 text-xs">
            <Link href="/albums">
              <ChevronLeft className="h-4 w-4" /> 返回相册管理
            </Link>
          </Button>
          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => setEditOpen(true)}>
            <Pencil className="h-4 w-4" /> 编辑相册
          </Button>
        </div>
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-xl font-bold">
            {album.name}
            <VisibilityBadge visibility={album.visibility} />
          </h1>
          {album.ownerName && <p className="mt-0.5 text-xs text-muted-foreground">来自用户：{album.ownerName}</p>}
          {album.description && <p className="mt-1 text-sm text-muted-foreground">{album.description}</p>}
        </div>
      </div>

      {items.length === 0 && !loading ? (
        <EmptyState title="相册里还没有图片" description="在「我的图片」中批量选择图片并移动到该相册" />
      ) : (
        <>
          {/* 按年分类：年份取自当前相册里的照片，选某一年就只看那一年的照片 */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">年份</span>
            <Select id="album-year" name="year" value={year} onChange={(e) => setYear(e.target.value)} className="h-8 w-28 text-xs" title="按年份筛选">
              <option value="">全部年份</option>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y} 年
                </option>
              ))}
            </Select>
          </div>
          {/* 选择与批量操作合成一条（与「我的图片」一致）：常驻显示，没有选中时批量按钮为灰态 */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-muted/40 px-2 py-1.5">
            {/* 选中本页开关 + 已选计数合并为一个控件（与「我的图片」一致） */}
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
            <span className="mx-0.5 h-4 w-px bg-border" />
            <span className="px-1 text-xs text-muted-foreground">批量操作</span>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              disabled={batching || selected.size === 0}
              onClick={batchRemove}
            >
              <FolderMinus className="h-4 w-4" /> 移出相册
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              disabled={batching || selected.size === 0}
              onClick={() => setGallery(true)}
              title="把选中图片设为公开（审核通过后进入公共画廊）"
            >
              <Images className="h-4 w-4" /> 进入画廊
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              disabled={batching || selected.size === 0}
              onClick={() => setGallery(false)}
              title="把选中图片设为私有，从公共画廊移出"
            >
              <ImageOff className="h-4 w-4" /> 移出画廊
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs"
              disabled={batching || selected.size === 0}
              onClick={openMove}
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
              variant="outline"
              className="h-8 text-xs"
              disabled={batching || selected.size !== 1}
              onClick={() => setCover([...selected][0])}
            >
              <ImageIcon className="h-4 w-4" /> 设为封面
            </Button>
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

          {/* 带复选框的网格：视频用 <video> 取首帧并常驻播放键，图片走缩略图；同一页出现多个年份时按年份分段 */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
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
                  <div className="group relative overflow-hidden rounded-lg border border-border">
                {img.kind === "video" ? (
                  // 视频没有缩略图：直接播首帧，点击卡片其余区域仍是选中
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
                    alt={img.filename}
                    width={400}
                    height={400}
                    loading="lazy"
                    className="aspect-square w-full cursor-pointer bg-muted object-cover"
                    onClick={() => toggle(img.id)}
                  />
                )}
                {/* 正中按钮：视频为常驻播放键（不随鼠标现隐），图片为 hover 放大键；点击进灯箱，不触发选中 */}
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
                  <input type="checkbox" name={`pick-${img.id}`} className="h-4 w-4 accent-current" checked={selected.has(img.id)} onChange={() => toggle(img.id)} />
                </label>
                {img.id === coverId && (
                  <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-xs text-white">
                    <ImageIcon className="h-3 w-3" /> 封面
                  </span>
                )}
                {/* hover 操作：重命名 / 设为封面 / 移出相册 */}
                <div className="absolute right-2 top-2 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                  <button
                    type="button"
                    aria-label="重命名"
                    title="重命名"
                    disabled={batching}
                    className="rounded-md bg-black/60 p-1.5 text-white hover:bg-black/80 disabled:opacity-50"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenameFor(img);
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  {img.id !== coverId && (
                    <button
                      type="button"
                      aria-label="设为封面"
                      title="设为封面"
                      disabled={batching}
                      className="rounded-md bg-black/60 p-1.5 text-white hover:bg-black/80 disabled:opacity-50"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCover(img.id);
                      }}
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="移出相册"
                    title="移出相册"
                    disabled={batching}
                    className="rounded-md bg-black/60 p-1.5 text-white hover:bg-black/80 disabled:opacity-50"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeOne(img.id);
                    }}
                  >
                    <FolderMinus className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-1.5 text-xs text-white opacity-0 transition-opacity group-hover:opacity-100">
                  <p className="truncate">{img.filename}</p>
                  {/* 上传者与时间：管理员查看他人相册（如「日常记录」）时显示图片来源 */}
                  {showUploader && (
                    <p className="truncate text-[0.65rem] text-white/80">
                      用户 {img.ownerName ?? "未知"} · {shortDate(img.createdAt)}
                    </p>
                  )}
                </div>
                {/* 行内重命名：点右上角铅笔后直接在图片底部就地编辑，Enter / 失焦保存，Esc 取消 */}
                {renameFor?.id === img.id && (
                  <InlineRenameInput
                    image={renameFor}
                    onDone={(saved) => {
                      setRenameFor(null);
                      if (saved) loadPage(page);
                    }}
                  />
                )}
              </div>
                </Fragment>
              );
            })}
          </div>

          {/* 翻页：与「我的图片」一致的游标分页；总张数排在「下一页」右侧同一行 */}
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

      {/* 灯箱放大查看（当前页内可左右切换，ESC 关闭；相册内不提供旋转） */}
      {preview !== null && (
        <Lightbox
          images={items}
          index={preview}
          onClose={() => setPreview(null)}
          onNavigate={setPreview}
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

      {/* 移动相册弹窗：把选中图片移到另一个相册 */}
      <Dialog open={moveOpen} onOpenChange={setMoveOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>移动到相册</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Select name="target-album" value={targetAlbum} onChange={(e) => setTargetAlbum(e.target.value)}>
              <option value="">选择相册…</option>
              {albums.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setMoveOpen(false)}>
                取消
              </Button>
              <Button disabled={batching || !targetAlbum} onClick={moveToAlbum}>
                {batching ? <Loader2 className="animate-spin" /> : null} 确定
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AlbumFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        album={{ id: album.id, name: album.name, description: album.description, visibility: album.visibility }}
        onSaved={async () => {
          // 编辑后从相册列表回读，头部名称/描述/可见性立即生效
          try {
            const res = await fetch("/api/albums");
            const json = await res.json();
            if (json.ok) {
              const updated = (json.data as { id: string; name: string; description: string | null; visibility: string; imageCount: number }[]).find(
                (a) => a.id === album.id
              );
              if (updated) setAlbum((a) => ({ ...a, name: updated.name, description: updated.description, visibility: updated.visibility }));
            }
          } catch {
            // 忽略：下次进入页面会刷新
          }
        }}
      />
    </div>
  );
}
