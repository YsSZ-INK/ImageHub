"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { isInk2Now } from "@/lib/skin";

// DawnUI's expand interaction, using the card's actual position as the origin.
// 仅在「水墨新版」皮肤下提供展开全屏；默认水墨皮肤就是一张普通卡片。
export function ExpandableCard({ children, label }: { children: ReactNode; label: string }) {
  const [ink2, setInk2] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => setInk2(isInk2Now()), []);
  const holder = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const origin = useRef<DOMRect | null>(null);
  const animation = useRef<Animation | null>(null);
  const open = () => {
    if (!holder.current) return;
    origin.current = holder.current.getBoundingClientRect();
    holder.current.style.height = `${origin.current.height}px`;
    setExpanded(true);
  };
  const close = useCallback(() => {
    const el = panel.current, target = holder.current?.getBoundingClientRect();
    if (!el || !target) { setExpanded(false); return; }
    animation.current?.cancel();
    const r = el.getBoundingClientRect();
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || !el.animate) { setExpanded(false); return; }
    const a = el.animate([
      { transform: "none" },
      { transform: `translate(${target.x - r.x}px, ${target.y - r.y}px) scale(${target.width / r.width}, ${target.height / r.height})` },
    ], { duration: 300, easing: "cubic-bezier(.22,1,.36,1)", fill: "forwards" });
    animation.current = a;
    a.onfinish = () => setExpanded(false);
  }, []);
  useLayoutEffect(() => {
    if (!expanded) {
      animation.current?.cancel();
      if (holder.current) holder.current.style.height = "";
      return;
    }
    const el = panel.current, from = origin.current;
    if (!el || !from || matchMedia("(prefers-reduced-motion: reduce)").matches || !el.animate) return;
    const to = el.getBoundingClientRect();
    animation.current = el.animate([
      { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width}, ${from.height / to.height})` },
      { transform: "none" },
    ], { duration: 380, easing: "cubic-bezier(.22,1,.36,1)" });
  }, [expanded]);
  useEffect(() => {
    if (!expanded) return;
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    trigger.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); }
      if (e.key === "Tab" && panel.current) {
        const focusable = [...panel.current.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), [tabindex="0"]')];
        if (!focusable.length) return;
        if (e.shiftKey && document.activeElement === focusable[0]) { e.preventDefault(); focusable.at(-1)?.focus(); }
        else if (!e.shiftKey && document.activeElement === focusable.at(-1)) { e.preventDefault(); focusable[0].focus(); }
      }
    };
    window.addEventListener("keydown", key);
    return () => { document.body.style.overflow = old; window.removeEventListener("keydown", key); trigger.current?.focus(); };
  }, [expanded, close]);
  useEffect(() => () => animation.current?.cancel(), []);
  if (!ink2) return <Card>{children}</Card>;
  return <div ref={holder} className="expandable-holder">
    {expanded && <div className="expandable-scrim" aria-hidden onClick={close} />}
    <div ref={panel} className={expanded ? "expandable-panel is-expanded" : "expandable-panel"}
      role={expanded ? "dialog" : undefined} aria-modal={expanded || undefined} aria-label={expanded ? label : undefined}>
      <Card className="relative h-full">
        <Button ref={trigger} variant="ghost" size="icon-sm" className="expand-card-trigger" onClick={expanded ? close : open}
          aria-label={expanded ? `收起${label}` : `展开${label}`} title={expanded ? "收起" : "展开全屏"}>
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </Button>
        {children}
      </Card>
    </div>
  </div>;
}
