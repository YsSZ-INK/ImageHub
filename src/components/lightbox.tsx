"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { X, ChevronLeft, ChevronRight, Download, Link2, Info, Loader2, RotateCcw, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatBytes, formatDate, buildSnippets, preloadRaw } from "@/lib/utils";
import type { ImageDTO } from "@/server/image.service";

// 灯箱：键盘可操作（← → 切换，ESC 关闭），图片带 alt；
// canRotate 开启后（本人图片）提供左右旋转 90°，旋转后原位写回并即时刷新
export function Lightbox({
  images,
  index,
  onClose,
  onNavigate,
  canRotate,
  onRotated,
  total,
  offset = 0,
  hasPrevPage = false,
  hasNextPage = false,
  onPageEdge,
}: {
  images: ImageDTO[];
  index: number;
  onClose: () => void;
  onNavigate: (i: number) => void;
  canRotate?: boolean;
  onRotated?: (img: ImageDTO) => void;
  // 跨页浏览：offset = 当前页之前的张数，total = 全部张数；到页首/页尾时通过 onPageEdge 让列表翻页
  total?: number | null;
  offset?: number;
  hasPrevPage?: boolean;
  hasNextPage?: boolean;
  onPageEdge?: (dir: "prev" | "next") => void | Promise<void>;
}) {
  const router = useRouter();
  const [showInfo, setShowInfo] = useState(false);
  // 灯箱用 Portal 渲染到 body：祖先（main 等）带 transform 时 fixed 会相对祖先而非视口定位，
  // 导致图片偏移——Portal 保证定位基准永远是视口
  const [portalReady, setPortalReady] = useState(false);
  // 加载状态：预览档（2560px）就绪先显示，原图就绪后替换；缓存命中时原图瞬间直出
  const [previewLoaded, setPreviewLoaded] = useState(false);
  const [hdLoaded, setHdLoaded] = useState(false);
  // 原图回源失败（网络差超时）自动重试：key 变化触发重新加载，最多 2 次
  const [hdRetry, setHdRetry] = useState(0);
  // 原图模式：在灯箱内直接以原始像素显示（不缩放适配），点按钮随时切回「适应窗口」
  const [showOriginal, setShowOriginal] = useState(false);
  // 旋转后的本地覆盖：id → 旋转接口返回的新 DTO（带新 version 的 URL），灯箱立即显示，无需等列表刷新
  const [rotated, setRotated] = useState<Record<string, ImageDTO>>({});
  const [rotating, setRotating] = useState(false);
  // 索引夹取：跨页翻页时父组件先切换页面、再回填索引，中间会有一帧越界，夹取后不会闪一下空白
  const safeIndex = images.length ? Math.min(Math.max(index, 0), images.length - 1) : 0;
  const base = images[safeIndex];
  const img = (base && rotated[base.id]) || base;
  const siteUrl = typeof window !== "undefined" ? window.location.origin : "";

  useEffect(() => {
    setPreviewLoaded(false);
    setHdLoaded(false);
    setHdRetry(0);
    setShowOriginal(false);
  }, [img?.rawUrl]);

  // 手机返回键：打开灯箱时压一条历史记录，按返回先关闭灯箱，而不是直接离开页面/回到登录页。
  // onClose 用 ref 持有，避免父组件每次渲染传新函数导致重复 pushState。
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // 只压一条历史记录（StrictMode 下 effect 会双跑）
  const pushedRef = useRef(false);
  // 本条历史记录的唯一标识：关闭后快速重开时，旧实例的延迟回退不会误退掉新实例的记录
  const historyIdRef = useRef(`${Date.now()}-${Math.random().toString(36).slice(2)}`);
  // 关闭时回退历史条目的定时器：StrictMode 的「挂载→卸载→重挂载」会先走到清理，
  // 立即 history.back() 触发的 popstate 会把刚打开的灯箱自己关掉（表现为点开闪一下就消失），
  // 因此延后一拍执行，重挂载时取消。
  const backTimerRef = useRef<number | null>(null);
  useEffect(() => {
    const openedAt = window.location.href;
    const poppedByBack = { current: false };
    if (backTimerRef.current !== null) {
      window.clearTimeout(backTimerRef.current);
      backTimerRef.current = null;
    }
    if (!pushedRef.current) {
      window.history.pushState({ ...(window.history.state ?? {}), ihLightbox: true, ihId: historyIdRef.current }, "");
      pushedRef.current = true;
    }
    function onPop() {
      poppedByBack.current = true;
      onCloseRef.current();
    }
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // 用户按返回关闭时已经被弹出，无需再动历史
      if (poppedByBack.current) return;
      backTimerRef.current = window.setTimeout(() => {
        backTimerRef.current = null;
        // 期间已重新挂载（上面的取消逻辑会清掉定时器）；页面已跳转也不再回退
        if (window.location.href !== openedAt) return;
        const st = window.history.state as { ihLightbox?: boolean; ihId?: string } | null;
        // 只退自己压入的那一条，避免误退新开灯箱的记录
        if (st?.ihLightbox && st.ihId === historyIdRef.current) window.history.back();
      }, 100);
    };
  }, []);

  // 相邻原图预取：显示当前图的同时后台加载前后各一张，翻页即显高清。
  // 仅在鼠标悬停设备上做——触屏设备打开灯箱就顺带下两张原图，弱网下反而拖慢当前图。
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia("(hover: hover)").matches) return;
    [images[index + 1], images[index - 1]].forEach((n) => {
      if (n && !n.mimeType.startsWith("video/")) preloadRaw(n.rawUrl);
    });
  }, [index, images]);

  const prev = useCallback(() => {
    if (index > 0) onNavigate(index - 1);
    else if (hasPrevPage && onPageEdge) void onPageEdge("prev");
    else onNavigate((images.length - 1 + images.length) % images.length);
  }, [index, images.length, hasPrevPage, onPageEdge, onNavigate]);
  const next = useCallback(() => {
    if (index < images.length - 1) onNavigate(index + 1);
    else if (hasNextPage && onPageEdge) void onPageEdge("next");
    else onNavigate((index + 1) % images.length);
  }, [index, images.length, hasNextPage, onPageEdge, onNavigate]);

  // 计数按「全部照片」显示：offset（本页之前的张数）+ 本页内位置；拿不到总数时退化为本页计数
  const pos = offset + safeIndex + 1;
  const count = total ?? offset + images.length;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === "ArrowRight") next();
      else if (e.key.toLowerCase() === "i") setShowInfo((v) => !v);
    }
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose, prev, next]);

  useEffect(() => {
    setPortalReady(true);
  }, []);

  if (!portalReady || !img) return null;
  const snippets = buildSnippets(img.id, img.filename, siteUrl);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(snippets.pageUrl);
      toast.success("已复制站内链接（打开需登录）");
    } catch {
      toast.error("复制失败");
    }
  }

  // 旋转当前图片（左转/右转 90°）：成功后用返回值本地覆盖显示，并通知父组件刷新列表数据
  async function rotate(dir: "left" | "right") {
    if (!img || rotating) return;
    setRotating(true);
    try {
      const res = await fetch(`/api/images/${img.id}/rotate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dir }),
      });
      const json = await res.json();
      if (json.ok) {
        setRotated((r) => ({ ...r, [img.id]: json.data }));
        onRotated?.(json.data);
        toast.success(dir === "left" ? "已逆时针旋转 90°" : "已顺时针旋转 90°");
      } else toast.error(json.error);
    } catch {
      toast.error("网络错误，请稍后再试");
    } finally {
      setRotating(false);
    }
  }

  return createPortal(
    <div
      className="anim-fade-in fixed inset-0 z-50 flex flex-col bg-neutral-950/92 backdrop-blur-2xl"
      role="dialog"
      aria-label="图片预览"
    >
      {/* 顶部：两颗悬浮胶囊（文件名 / 操作），不再是一条通栏黑条 */}
      <div className="pointer-events-none flex items-start justify-between gap-3 p-3 sm:p-4">
        <div className="pointer-events-auto flex min-w-0 items-center gap-2 rounded-full border border-white/10 bg-white/[0.06] py-1.5 pl-3 pr-2.5 text-xs text-white/85 backdrop-blur-md">
          <span className="max-w-[38vw] truncate sm:max-w-[46vw]">{img.filename}</span>
          <span className="shrink-0 tabular-nums text-white/40">
            {pos}/{count}
          </span>
        </div>
        <div className="pointer-events-auto flex shrink-0 items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.06] p-1 backdrop-blur-md">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setShowInfo((v) => !v)}
            aria-label="信息"
            className="h-8 w-8 rounded-full text-white/75 hover:bg-white/10 hover:text-white"
          >
            <Info className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={copyLink}
            aria-label="复制站内链接"
            className="h-8 w-8 rounded-full text-white/75 hover:bg-white/10 hover:text-white"
          >
            <Link2 className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="下载"
            className="h-8 w-8 rounded-full text-white/75 hover:bg-white/10 hover:text-white"
            onClick={() => router.push(`/api/images/${img.id}/download`)}
          >
            <Download className="h-4 w-4" />
          </Button>
          {img.kind !== "video" && (
            <Button
              variant="ghost"
              aria-label={showOriginal ? "适应窗口" : "查看原图"}
              aria-pressed={showOriginal}
              title={showOriginal ? "切回适应窗口" : "在当前画面直接显示原始像素"}
              className={`h-8 rounded-full px-2.5 text-xs font-normal ${
                showOriginal ? "bg-white/15 text-white hover:bg-white/20" : "text-white/75 hover:bg-white/10 hover:text-white"
              }`}
              onClick={() => setShowOriginal((v) => !v)}
            >
              {showOriginal ? "适应窗口" : "查看原图"}
            </Button>
          )}
          {canRotate && img.kind !== "video" && (
            <>
              <Button
                variant="ghost"
                size="icon"
                aria-label="逆时针旋转"
                title="逆时针旋转 90°"
                disabled={rotating}
                className="h-8 w-8 rounded-full text-white/75 hover:bg-white/10 hover:text-white"
                onClick={() => rotate("left")}
              >
                <RotateCcw className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="顺时针旋转"
                title="顺时针旋转 90°"
                disabled={rotating}
                className="h-8 w-8 rounded-full text-white/75 hover:bg-white/10 hover:text-white"
                onClick={() => rotate("right")}
              >
                <RotateCw className="h-4 w-4" />
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={onClose}
            aria-label="关闭"
            className="h-8 w-8 rounded-full text-white hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden pb-16">
        <Button
          variant="ghost"
          size="icon"
          onClick={prev}
          aria-label="上一张"
          className="absolute left-2 z-10 h-10 w-10 rounded-full border border-white/10 bg-white/[0.06] text-white backdrop-blur-md hover:bg-white/15 sm:left-4"
        >
          <ChevronLeft className="h-6 w-6" />
        </Button>
        {img.kind === "video" ? (
          // 视频：灯箱内直接播放（autoPlay + controls）
          <video
            key={img.id}
            src={img.rawUrl}
            controls
            autoPlay
            playsInline
            className="anim-zoom-in max-h-full max-w-full"
          />
        ) : showOriginal ? (
          // 原图模式：不做缩放适配，按原始像素铺开，超出窗口时容器内滚动
          <div className="h-full w-full overflow-auto">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={`${img.id}-orig`}
              src={img.rawUrl}
              alt={img.filename}
              className="mx-auto block max-w-none"
              draggable={false}
            />
          </div>
        ) : (
          /* 预览档垫底（1600px WebP，几百 KB，秒级就绪）+ 原图覆盖（就绪后无缝替换）。
             容器恒定占满内容区、inset-0 m-auto 居中：加载前后图片位置零跳变 */
          <div className="relative h-full w-full">
            {!previewLoaded && !hdLoaded && (
              <Loader2 className="absolute left-1/2 top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 animate-spin text-white/40" />
            )}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {!hdLoaded && (
              <img
                key={`${img.id}-pv`}
                src={`${img.thumbUrl}&w=${typeof window !== "undefined" && window.innerWidth < 1280 ? 1600 : 2560}`}
                alt=""
                aria-hidden
                onLoad={() => setPreviewLoaded(true)}
                className={`anim-zoom-in absolute inset-0 m-auto max-h-full max-w-full object-contain select-none transition-opacity duration-200 ${
                  previewLoaded ? "opacity-100" : "opacity-0"
                }`}
                draggable={false}
              />
            )}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={`${img.id}-${hdRetry}`}
              src={img.rawUrl}
              alt={img.filename}
              onLoad={() => setHdLoaded(true)}
              onError={() => {
                if (hdRetry < 2) setTimeout(() => setHdRetry((n) => n + 1), 8000);
              }}
              className={`anim-zoom-in absolute inset-0 m-auto max-h-full max-w-full object-contain select-none transition-opacity duration-300 ${
                hdLoaded ? "opacity-100" : "opacity-0"
              }`}
              draggable={false}
            />
          </div>
        )}
        <Button
          variant="ghost"
          size="icon"
          onClick={next}
          aria-label="下一张"
          className="absolute right-2 z-10 h-10 w-10 rounded-full border border-white/10 bg-white/[0.06] text-white backdrop-blur-md hover:bg-white/15 sm:right-4"
        >
          <ChevronRight className="h-6 w-6" />
        </Button>

        {/* 底部居中浮动胶囊：可点切换，移动端也能用 */}
        <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
          <div className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-white/10 bg-neutral-900/70 p-1 text-xs text-white/80 shadow-2xl backdrop-blur-md">
            <button onClick={prev} aria-label="上一张" className="rounded-full p-1.5 transition-colors hover:bg-white/10">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="px-1 tabular-nums">
              {pos} / {count}
            </span>
            <button onClick={next} aria-label="下一张" className="rounded-full p-1.5 transition-colors hover:bg-white/10">
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        {showInfo && (
          <aside className="anim-fade-in absolute right-3 top-0 z-20 w-56 rounded-2xl border border-white/10 bg-neutral-900/85 p-3.5 text-xs text-white/80 shadow-2xl backdrop-blur-xl sm:right-4 sm:w-64">
            <p className="mb-2 text-[0.6875rem] font-medium tracking-widest text-white/35">信息</p>
            <dl className="space-y-1.5">
              {img.kind !== "video" && (
                <div className="flex justify-between gap-3">
                  <dt className="text-white/45">尺寸</dt>
                  <dd className="tabular-nums">
                    {img.width} × {img.height}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-3">
                <dt className="text-white/45">大小</dt>
                <dd className="tabular-nums">{formatBytes(img.size)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-white/45">格式</dt>
                <dd className="truncate">{img.mimeType}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-white/45">上传</dt>
                <dd className="tabular-nums">{formatDate(img.createdAt)}</dd>
              </div>
              {img.ownerName && (
                <div className="flex justify-between gap-3">
                  <dt className="text-white/45">上传者</dt>
                  <dd className="truncate">{img.ownerName}</dd>
                </div>
              )}
            </dl>
            <p className="mt-3 border-t border-white/10 pt-2 text-[0.6875rem] text-white/35">
              ← → 切换 · ESC 关闭 · I 信息
            </p>
          </aside>
        )}
      </div>
    </div>,
    document.body
  );
}
