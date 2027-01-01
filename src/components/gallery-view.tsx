"use client";

import { useEffect, useState } from "react";
import { Maximize2, LayoutGrid, Columns3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { ImageGrid, EmptyState, GridSkeleton } from "@/components/image-grid";
import { Pager } from "@/components/pager";
import { Slideshow } from "@/components/slideshow";
import { LiquidBackdrop } from "@/components/liquid-glass-ui";
import { useCursorPager } from "@/lib/use-cursor-pager";
import type { ImageDTO } from "@/server/image.service";

// 画廊视图：按年筛选 + 方格/瀑布流切换 + 翻页浏览（与「我的图片」用同一个 Pager，显示共 N 页 / 共 N 张图片）
// 默认方格：等比方格行对齐，配合每页 24 张（2/4/6 列可整除）不会在右下角留下空位；
// 瀑布流按列高均衡分栏，末列天然可能短一截，需要时再手动切换。
// initialItems 可省略：省略时先渲染骨架，再由 useCursorPager 客户端拉取首屏，
// 用于「页面框架先出来、图片随后加载」的场景（如登录后的画廊页）
export function GalleryView({
  initialItems,
  initialCursor,
  initialTotal,
  query,
  emptyTitle = "还没有图片",
  emptyDescription,
  showOwner = false,
}: {
  initialItems?: ImageDTO[];
  initialCursor?: string | null;
  initialTotal?: number;
  query: Record<string, string | undefined>;
  emptyTitle?: string;
  emptyDescription?: string;
  showOwner?: boolean;
}) {
  const [layout, setLayout] = useState<"waterfall" | "grid">("grid");
  // 大屏模式：整屏逐张播放当前列表
  const [slideshow, setSlideshow] = useState(false);
  // 按年分类：空 = 全部年份。相册/画廊支持，用户主页（scope=user）没有年份接口，不显示下拉
  const [year, setYear] = useState("");
  const [years, setYears] = useState<number[]>([]);
  const supportsYear = query.scope === "gallery" || query.scope === "album";

  const { items, page, hasNext, loading, gotoPage, total, totalPages } = useCursorPager(
    { ...query, ...(year ? { year } : {}) },
    { initialItems, initialCursor, initialTotal }
  );

  // 年份列表随当前范围重取；范围内已没有该年份时清空筛选，避免筛成空列表
  useEffect(() => {
    if (!supportsYear) return;
    const sp = new URLSearchParams({ scope: String(query.scope) });
    if (query.albumId) sp.set("albumId", query.albumId);
    fetch(`/api/images/years?${sp}`)
      .then((r) => r.json())
      .then((json) => {
        if (!json.ok) return;
        const list: number[] = json.data.years ?? [];
        setYears(list);
        setYear((cur) => (cur && !list.includes(Number(cur)) ? "" : cur));
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.scope, query.albumId]);

  // 首屏数据未到：先给骨架，避免闪现「画廊还是空的」
  if (items.length === 0 && loading) return <GridSkeleton />;

  return (
    <div className="space-y-4">
      {/* 顶部工具行：年份下拉（有年份可选时才出现）+ 布局切换 */}
      <div className="workspace-toolbar flex items-center justify-end gap-2">
        <LiquidBackdrop className="lg-toolbar" cornerRadius={18} displacementScale={22} blurAmount={0.24} saturation={155} aberrationIntensity={1.3} />
        <div className="workspace-toolbar-label"><span className="workspace-toolbar-dot" />图片浏览 <span className="text-xs font-normal text-muted-foreground">{total !== null ? `共 ${total} 张` : ""}</span></div>
        <div className="flex flex-wrap items-center gap-2">
        {supportsYear && years.length > 0 && (
          <Select
            id="gallery-year"
            name="year"
            value={year}
            onChange={(e) => setYear(e.target.value)}
            className="h-8 w-28 text-xs"
            title="按年份筛选"
          >
            <option value="">全部年份</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y} 年
              </option>
            ))}
          </Select>
        )}
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label="大屏模式"
            title="大屏模式：整屏逐张播放"
            disabled={items.length === 0}
            onClick={() => setSlideshow(true)}
          >
            <Maximize2 className="h-4 w-4" />
          </Button>
          <Button variant={layout === "waterfall" ? "secondary" : "ghost"} size="icon" aria-label="瀑布流" onClick={() => setLayout("waterfall")}>
            <Columns3 className="h-4 w-4" />
          </Button>
          <Button variant={layout === "grid" ? "secondary" : "ghost"} size="icon" aria-label="方格" onClick={() => setLayout("grid")}>
            <LayoutGrid className="h-4 w-4" />
          </Button>
        </div>
        </div>
      </div>

      {items.length === 0 ? (
        <EmptyState title={emptyTitle} description={emptyDescription} />
      ) : (
        <ImageGrid
          items={items}
          layout={layout}
          showOwner={showOwner}
          showVisibility={false}
          paging={{ total, page, hasNext, goPage: (p) => void gotoPage(p) }}
        />
      )}

      {/* 翻页：与「我的图片」同一个 Pager，页码写成「第 X / N 页」，总数跟在「下一页」右侧 */}
      {items.length > 0 && (
        <Pager
          page={page}
          hasNext={hasNext}
          totalPages={totalPages}
          disabled={loading}
          onGo={gotoPage}
          summary={`共 ${total ?? items.length} 张图片`}
        />
      )}
      {/* 大屏模式浮层：逐张全屏显示，5 秒自动轮播 */}
      {slideshow && items.length > 0 && <Slideshow items={items} onClose={() => setSlideshow(false)} />}
    </div>
  );
}
