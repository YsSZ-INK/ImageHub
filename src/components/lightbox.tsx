"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { X, ChevronLeft, ChevronRight, Download, Link2, Info, Loader2, RotateCcw, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatBytes, formatDate, buildSnippets, preloadRaw } from "@/lib/utils";
import type { ImageDTO } from "@/server/image.service";
import { animatePreview } from "@/lib/preview-motion";

// 灯箱：键盘可操作（← → 切换，ESC 关闭），图片带 alt；
// canRotate 开启后（本人图片）提供左右旋转 90°——纯本地预览角度，不改服务器上的图片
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
  // 旋转写回服务器成功后回调：父组件用它刷新列表，让列表里的缩略图也换成新方向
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
  // 原图模式：显示上传时的原始字节（未重编码），依然按窗口适配，不放大铺开
  const [showOriginal, setShowOriginal] = useState(false);
  // 本地预览角度：id → 累计角度（90 的倍数）。只影响灯箱里的显示，服务端图片不变
  const [localRot, setLocalRot] = useState<Record<string, number>>({});
  // 已经把方向写回服务器的结果：id → 旋转接口返回的新 DTO（带新 version 的 URL），列表刷新前先用它显示
  const [saved, setSaved] = useState<Record<string, ImageDTO>>({});
  const [applying, setApplying] = useState(false);
  // 内容区尺寸：转 90°/270° 后图片外接矩形会反过来，用它算一个 ≤1 的缩放系数，保证整张图仍在窗口内
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  // 索引夹取：跨页翻页时父组件先切换页面、再回填索引，中间会有一帧越界，夹取后不会闪一下空白
  const safeIndex = images.length ? Math.min(Math.max(index, 0), images.length - 1) : 0;
  const base = images[safeIndex];
  const img = (base && saved[base.id]) || base;
  const closingRef = useRef(false);
  const initialPreview = useRef(false);
  useEffect(() => {
    if (!portalReady || !img || initialPreview.current) return;
    initialPreview.current = true;
    void animatePreview(img, boxRef.current, false);
  }, [portalReady, img]);
  const closePreview = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    if (!img) { onClose(); return; }
    void animatePreview(img, boxRef.current, true).then(onClose);
  }, [img, onClose]);
  const spin = img ? (((localRot[img.id] ?? 0) % 360) + 360) % 360 : 0;
  // 旋转 90°/270° 时的等比缩小系数：先按窗口算出正常适配比例，再按转过后的外接矩形收一次
  let fitScale = 1;
  if (spin % 180 !== 0 && img && img.width > 0 && img.height > 0 && box.w > 0 && box.h > 0) {
    const fitted = Math.min(box.w / img.width, box.h / img.height);
    fitScale = Math.min(1, box.w / (img.height * fitted), box.h / (img.width * fitted));
  }
  const imgTransform = `rotate(${spin}deg)${fitScale < 1 ? ` scale(${fitScale.toFixed(4)})` : ""}`;
  // 覆盖层要加载的地址：默认压缩版原图，切到原图模式换成上传时的原件
  const hdSrc = img ? (showOriginal ? img.originalUrl ?? img.rawUrl : img.rawUrl) : undefined;
  const siteUrl = typeof window !== "undefined" ? window.location.origin : "";

  useEffect(() => {
    setPreviewLoaded(false);
    setHdLoaded(false);
    setHdRetry(0);
    setShowOriginal(false);
  }, [img?.rawUrl]);

  // 切换「压缩版 / 原件」时重新走一遍加载：垫底的预览档先顶上，原件就绪后无缝替换
  useEffect(() => {
    setHdLoaded(false);
    setHdRetry(0);
  }, [hdSrc]);

  // 观测内容区尺寸（窗口缩放、灯箱重新挂载），供上面旋转适配计算使用
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const update = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [portalReady, img?.id]);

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
      if (e.key === "Escape") closePreview();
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
  }, [closePreview, prev, next]);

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

  // 旋转当前图片（左转/右转 90°）：只累加本地 CSS 角度，服务端图片不动。
  // 想把方向真正写回服务器时，点旁边的「应用到服务器」由用户自己决定
  function rotate(dir: "left" | "right") {
    if (!img) return;
    const id = img.id;
    const delta = dir === "right" ? 90 : -90;
    setLocalRot((r) => ({ ...r, [id]: (r[id] ?? 0) + delta }));
  }

  // 把当前本地角度写回服务器：服务端重编码原图并自增 version，成功后清掉本地角度、
  // 用返回的新 DTO 顶替显示（同 URL 已进缓存，无缝替换），并通知父组件刷新列表
  async function applyRotation() {
    if (!img || applying || spin === 0) return;
    const target = img;
    const deg = spin;
    setApplying(true);
    try {
      const res = await fetch(`/api/images/${target.id}/rotate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deg }),
      });
      const json = await res.json();
      if (!json.ok) {
        toast.error(json.error);
        return;
      }
      const next = json.data as ImageDTO;
      // 新图先解码完成再切换，避免「先归零变回原方向、再转回来」的闪烁
      await new Promise<void>((resolve) => {
        const pre = new Image();
        pre.onload = () => resolve();
        pre.onerror = () => resolve();
        pre.src = next.rawUrl;
      });
      setLocalRot((r) => ({ ...r, [target.id]: 0 }));
      setSaved((s) => ({ ...s, [target.id]: next }));
      onRotated?.(next);
      toast.success("已把旋转应用到服务器");
    } catch {
      toast.error("网络错误，请稍后再试");
    } finally {
      setApplying(false);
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
              aria-label={showOriginal ? "切回压缩版" : "查看原图"}
              aria-pressed={showOriginal}
              title={
                showOriginal
                  ? "正在显示上传时的原始文件，点击切回压缩版"
                  : "显示上传时的原始文件（未重编码），按窗口适配不放大"
              }
              className={`h-8 rounded-full px-2.5 text-xs font-normal ${
                showOriginal ? "bg-white/15 text-white hover:bg-white/20" : "text-white/75 hover:bg-white/10 hover:text-white"
              }`}
              onClick={() => setShowOriginal((v) => !v)}
            >
              {showOriginal ? "压缩版" : "查看原图"}
            </Button>
          )}
          {canRotate && img.kind !== "video" && (
            <>
              <Button
                variant="ghost"
                size="icon"
                aria-label="逆时针旋转"
                title="逆时针旋转 90°（仅本地预览，不修改服务器图片）"
                className="h-8 w-8 rounded-full text-white/75 hover:bg-white/10 hover:text-white"
                onClick={() => rotate("left")}
              >
                <RotateCcw className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="顺时针旋转"
                title="顺时针旋转 90°（仅本地预览，不修改服务器图片）"
                className="h-8 w-8 rounded-full text-white/75 hover:bg-white/10 hover:text-white"
                onClick={() => rotate("right")}
              >
                <RotateCw className="h-4 w-4" />
              </Button>
              {/* 用户自己决定这次旋转要不要落到服务器：只有本地转过才出现，转回 0° 自动隐藏 */}
              {spin !== 0 && (
                <Button
                  variant="ghost"
                  aria-label="应用到服务器"
                  title={`把当前方向（顺时针 ${spin}°）写回服务器，列表与分享链接都会跟着变`}
                  disabled={applying}
                  className="h-8 rounded-full bg-amber-400/15 px-2.5 text-xs font-normal text-amber-200 hover:bg-amber-400/25 hover:text-amber-100"
                  onClick={applyRotation}
                >
                  {applying ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : null}
                  应用到服务器
                </Button>
              )}
            </>
          )}
          <Button
            variant="ghost"
            size="icon"
            onClick={closePreview}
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
        ) : (
          /* 预览档垫底（1600px WebP，几百 KB，秒级就绪）+ 目标版本覆盖（压缩版原图 / 上传原件）。
             容器恒定占满内容区、inset-0 m-auto 居中：加载前后图片位置零跳变；
             旋转是本地 CSS 变换，90°/270° 时用 fitScale 等比缩小，整张图仍然完整可见 */
          <div ref={boxRef} className="relative h-full w-full">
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
                style={{ transform: imgTransform }}
                className={`anim-zoom-in absolute inset-0 m-auto max-h-full max-w-full object-contain select-none transition-[opacity,transform] duration-200 ${
                  previewLoaded ? "opacity-100" : "opacity-0"
                }`}
                draggable={false}
              />
            )}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={`${img.id}-${showOriginal ? "orig" : "hd"}-${hdRetry}`}
              src={hdSrc}
              alt={img.filename}
              onLoad={() => setHdLoaded(true)}
              onError={() => {
                if (hdRetry < 2) setTimeout(() => setHdRetry((n) => n + 1), 8000);
              }}
              style={{ transform: imgTransform }}
              className={`anim-zoom-in absolute inset-0 m-auto max-h-full max-w-full object-contain select-none transition-[opacity,transform] duration-300 ${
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
                  <dt className="text-white/45">用户</dt>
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
