"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, RotateCw, X } from "lucide-react";
import type { ImageDTO } from "@/server/image.service";

// 大屏模式：整屏播放当前列表（逐张全屏显示，可自动轮播），ESC / 点右上角关闭。
// 进入时顺带请求浏览器全屏（失败也不影响，自身已经是覆盖全屏的浮层）
export function Slideshow({
  items,
  startIndex = 0,
  onClose,
}: {
  items: ImageDTO[];
  startIndex?: number;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(Math.min(Math.max(startIndex, 0), Math.max(items.length - 1, 0)));
  const [playing, setPlaying] = useState(true);
  const [direction, setDirection] = useState<"next" | "prev">("next");
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(false);
  }, []);
  // 本地预览角度：id → 累计角度（90 的倍数）。只影响大屏里的显示，服务端图片不变
  const [localRot, setLocalRot] = useState<Record<string, number>>({});
  // 舞台尺寸：转 90°/270° 后图片外接矩形会反过来，用它算一个 ≤1 的缩放系数，保证整张图仍完整可见
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const safeIndex = items.length ? Math.min(Math.max(index, 0), items.length - 1) : 0;
  const img = items[safeIndex];
  const spin = img ? (((localRot[img.id] ?? 0) % 360) + 360) % 360 : 0;
  // 先按舞台算出正常适配比例，再按转过后的外接矩形收一次
  let fitScale = 1;
  if (spin % 180 !== 0 && img && img.width > 0 && img.height > 0 && stage.w > 0 && stage.h > 0) {
    const fitted = Math.min(stage.w / img.width, stage.h / img.height);
    fitScale = Math.min(1, stage.w / (img.height * fitted), stage.h / (img.width * fitted));
  }
  const imgTransform = `rotate(${spin}deg)${fitScale < 1 ? ` scale(${fitScale.toFixed(4)})` : ""}`;

  const next = useCallback(() => { setDirection("next"); setIndex((i) => Math.min(i + 1, items.length - 1)); }, [items.length]);
  const prev = useCallback(() => { setDirection("prev"); setIndex((i) => Math.max(i - 1, 0)); }, []);
  // 旋转当前图片（左转/右转 90°）：纯本地视觉预览，不请求服务端、不改服务器上的图片
  const rotate = useCallback((dir: "left" | "right") => {
    const target = items[safeIndex];
    if (!target) return;
    const delta = dir === "right" ? 90 : -90;
    setLocalRot((r) => ({ ...r, [target.id]: (r[target.id] ?? 0) + delta }));
  }, [items, safeIndex]);

  // 观测舞台尺寸（窗口缩放、进出全屏），供旋转后的适配计算使用
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => setStage({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 进入大屏：请求浏览器全屏；退出时同步退出全屏
  useEffect(() => {
    const el = document.documentElement;
    void el.requestFullscreen?.().catch(() => {});
    return () => {
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
    };
  }, []);

  // 用户按 F11/ESC 退出全屏时一并关掉大屏模式，避免“全屏退出但浮层还在”
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) onClose();
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [onClose]);

  // 键盘：← → 切换、空格暂停/播放、ESC 关闭
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === "ArrowRight") next();
      else if (e.key === " ") {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, onClose]);

  // 自动轮播：默认 5 秒一张，播到最后一张停住
  useEffect(() => {
    if (!playing || items.length < 2) return;
    if (safeIndex >= items.length - 1) return;
    const t = setTimeout(next, 5000);
    return () => clearTimeout(t);
  }, [playing, safeIndex, items.length, next]);

  // 预取下一张，切过去时不用等
  useEffect(() => {
    const nx = items[safeIndex + 1];
    if (!nx) return;
    const pre = new Image();
    pre.src = nx.kind === "video" ? nx.rawUrl : `${nx.thumbUrl}&w=2560`;
  }, [items, safeIndex]);

  if (!img) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black" role="dialog" aria-label="大屏模式">
      {img.kind !== "video" && <div key={`light-${img.id}`} aria-hidden className="carousel-light" style={{ backgroundImage: `url("${img.thumbUrl}&w=400")` }} />}
      <div className="carousel-neighbors" aria-hidden="true">
        {[items[safeIndex - 1], items[safeIndex + 1]].map((neighbor, side) => neighbor && neighbor.kind !== "video" ? (
          <div key={neighbor.id} className={side === 0 ? "carousel-neighbor previous" : "carousel-neighbor next"}
            style={{ backgroundImage: `url("${neighbor.thumbUrl}&w=400")` }} />
        ) : null)}
      </div>
      {/* 图片 / 视频：整屏等比显示，四周留一点边距 */}
      <div ref={stageRef} className="carousel-stage absolute inset-0 flex items-center justify-center p-3 sm:p-6">
        {img.kind === "video" ? (
          <video
            key={img.id}
            src={img.rawUrl}
            controls
            autoPlay
            playsInline
            className="max-h-full max-w-full"
          />
        ) : (
          <div key={img.id} className="carousel-frame" data-direction={direction}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`${img.thumbUrl}&w=2560`}
            alt={img.filename}
            style={{ transform: imgTransform }}
            className="max-h-full max-w-full object-contain transition-transform duration-200 select-none"
            draggable={false}
          />
          </div>
        )}
      </div>

      {/* 顶部：文件名 + 序号 + 控制按钮 */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3 sm:p-4">
        <span className="pointer-events-auto truncate rounded-full bg-white/10 px-3 py-1 text-xs text-white/85 backdrop-blur-md">
          {img.filename} · {safeIndex + 1}/{items.length}
        </span>
        <div className="pointer-events-auto flex items-center gap-1 rounded-full bg-white/10 p-1 text-white/85 backdrop-blur-md">
          {img.kind !== "video" && (
            <>
              <button
                type="button"
                onClick={() => rotate("left")}
                aria-label="逆时针旋转"
                title="逆时针旋转 90°（仅本地预览，不修改服务器图片）"
                className="rounded-full p-2 transition-colors hover:bg-white/15"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => rotate("right")}
                aria-label="顺时针旋转"
                title="顺时针旋转 90°（仅本地预览，不修改服务器图片）"
                className="rounded-full p-2 transition-colors hover:bg-white/15"
              >
                <RotateCw className="h-4 w-4" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? "暂停轮播" : "自动播放"}
            title={playing ? "暂停轮播" : "自动播放"}
            className="rounded-full p-2 transition-colors hover:bg-white/15"
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="退出大屏"
            title="退出大屏（ESC）"
            className="rounded-full p-2 transition-colors hover:bg-white/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* 左右切换 */}
      <button
        type="button"
        onClick={prev}
        disabled={safeIndex === 0}
        aria-label="上一张"
        className="absolute left-2 z-10 rounded-full bg-black/40 p-3 text-white/80 backdrop-blur-md transition-colors hover:bg-black/60 disabled:opacity-30 sm:left-4"
      >
        <ChevronLeft className="h-7 w-7" />
      </button>
      <button
        type="button"
        onClick={next}
        disabled={safeIndex >= items.length - 1}
        aria-label="下一张"
        className="absolute right-2 z-10 rounded-full bg-black/40 p-3 text-white/80 backdrop-blur-md transition-colors hover:bg-black/60 disabled:opacity-30 sm:right-4"
      >
        <ChevronRight className="h-7 w-7" />
      </button>
    </div>
  );
}
