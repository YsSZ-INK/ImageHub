"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef } from "react";
import LiquidGlass from "liquid-glass-react";
import { useSkin } from "@/components/skin-context";
import {
  Users,
  Images,
  Settings,
  LayoutDashboard,
  UploadCloud,
  Folder,
  Trash2,
  Newspaper,
  type LucideIcon,
} from "lucide-react";

// 图标映射：服务端只能传字符串，客户端按名取图标（组件函数不能跨 RSC 边界传递）
export const NAV_ICONS: Record<string, LucideIcon> = {
  users: Users,
  images: Images,
  settings: Settings,
  layout: LayoutDashboard,
  upload: UploadCloud,
  folder: Folder,
  trash: Trash2,
  news: Newspaper,
};

type NavItem = { href: string; label: string; icon: string };

/** 侧栏导航：激活项竖墨条（书签批注样式）；horizontal 模式用于移动端顶部横向滚动导航（激活项底部墨点）。
 *  水墨新版皮肤下改用滑动的高亮块（elastic-nav-highlight），旧装饰在皮肤下隐藏，见 globals.css。 */
export function SideNav({ items, horizontal = false }: { items: NavItem[]; horizontal?: boolean }) {
  const pathname = usePathname();
  const nav = useRef<HTMLElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const previous = useRef<DOMRect | null>(null);
  useLayoutEffect(() => {
    const root = nav.current, bar = indicator.current;
    if (!root || !bar) return;
    const update = () => {
      const active = root.querySelector<HTMLElement>('[aria-current="page"]');
      if (!active) { bar.hidden = true; previous.current = null; return; }
      const a = active.getBoundingClientRect(), r = root.getBoundingClientRect();
      const box = new DOMRect(a.left - r.left + root.scrollLeft, a.top - r.top, a.width, a.height);
      bar.hidden = false;
      Object.assign(bar.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` });
      const old = previous.current;
      if (old && !matchMedia("(prefers-reduced-motion: reduce)").matches && (old.x !== box.x || old.y !== box.y)) {
        const dx = old.x - box.x, dy = old.y - box.y;
        bar.animate([
          { transform: `translate(${dx}px, ${dy}px) scale(${old.width / box.width}, ${old.height / box.height})`, transformOrigin: "top left" },
          { transform: `translate(${dx / 2}px, ${dy / 2}px) scale(${horizontal ? 1 + Math.abs(dx) / box.width * .38 : 1}, ${horizontal ? 1 : 1 + Math.abs(dy) / box.height * .38})`, transformOrigin: "top left", offset: .52 },
          { transform: "none", transformOrigin: "top left" },
        ], { duration: 470, easing: "cubic-bezier(.22, 1.35, .36, 1)" });
      }
      previous.current = box;
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    return () => { observer.disconnect(); bar.getAnimations().forEach((a) => a.cancel()); };
  }, [pathname, horizontal]);
  return (
    <nav ref={nav} className={`side-nav relative ${horizontal ? "side-nav-horizontal flex gap-1 overflow-x-auto" : "side-nav-vertical space-y-1"}`}>
      <span ref={indicator} hidden aria-hidden className="elastic-nav-highlight" />
      {items.map((item) => {
        const active = pathname === item.href;
        const Icon = NAV_ICONS[item.icon] ?? Images;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`side-link relative z-[1] flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-display tracking-wide transition-colors ${
              active
                ? "bg-foreground/[0.06] font-medium text-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            {active && (
              horizontal
                ? <span className="side-active-dot absolute bottom-0 left-1/2 h-[3px] w-4 -translate-x-1/2 rounded-full bg-seal" />
                : <span className="side-active-bar absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-full bg-seal" />
            )}
            <Icon className="h-4 w-4" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

// 顶栏中央的快捷导航：
// - 水墨新版：原生 CSS 玻璃 Dock（鼠标靠近时图标弹性放大）
// - 液态玻璃：外层为 rdev/liquid-glass-react 的 <LiquidGlass>（位移折射 + 色散边缘 + 鼠标跟随弹性位移）
// - 默认水墨：不渲染
export function GlassDock({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  const skin = useSkin();
  if (skin === "ink") return null;
  const dock = (
    <nav aria-label="快捷导航" className="glass-dock"
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const links = e.currentTarget.querySelectorAll<HTMLElement>("a");
        links.forEach((el) => {
          const r = el.getBoundingClientRect();
          const distance = Math.abs(e.clientX - (r.left + r.width / 2));
          el.style.setProperty("--dock-scale", String(1 + .38 * Math.exp(-distance * distance / 2200)));
        });
      }} onPointerLeave={(e) => e.currentTarget.querySelectorAll<HTMLElement>("a").forEach((el) => el.style.removeProperty("--dock-scale"))}>
      {items.map((item) => {
        const Icon = NAV_ICONS[item.icon] ?? Images;
        return <Link key={item.href} href={item.href} title={item.label} aria-label={item.label} aria-current={pathname === item.href ? "page" : undefined}>
          <Icon className="size-4" /><span className="dock-label">{item.label}</span>
        </Link>;
      })}
    </nav>
  );
  if (skin === "ink2") return dock;
  return (
    <LiquidGlass
      className="ink-liquid-dock"
      style={{ position: "absolute", top: "50%", left: "50%" }}
      cornerRadius={999}
      padding="6px 10px"
      displacementScale={64}
      blurAmount={0.22}
      saturation={155}
      aberrationIntensity={1.6}
      elasticity={0.28}
      mode="standard"
    >
      {dock}
    </LiquidGlass>
  );
}
