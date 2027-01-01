"use client";

import { useEffect } from "react";
import { isInk2Now } from "@/lib/skin";

// Native adaptations of DawnUI's glass lighting and spring interactions.
// 仅在「水墨新版」皮肤下启用，默认水墨皮肤保持原有静态交互。
export function ConsoleMotion() {
  useEffect(() => {
    if (!isInk2Now()) return;
    const root = document.querySelector<HTMLElement>(".console-shell");
    if (!root) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const fine = matchMedia("(pointer: fine) and (hover: hover)");
    let card: HTMLElement | null = null;
    let button: HTMLElement | null = null;
    const clear = () => {
      card?.style.removeProperty("--light-x"); card?.style.removeProperty("--light-y");
      card?.removeAttribute("data-lit"); card = null;
      button?.style.removeProperty("--mag-x"); button?.style.removeProperty("--mag-y"); button = null;
    };
    const move = (e: PointerEvent) => {
      if (!fine.matches || reduced.matches || !(e.target instanceof Element)) return;
      const nextCard = e.target.closest<HTMLElement>('[data-slot="card"], [data-formation-item], [data-reveal-item]');
      const nextButton = e.target.closest<HTMLElement>('[data-slot="button"]');
      if (card !== nextCard || button !== nextButton) clear();
      card = nextCard; button = nextButton;
      if (card) {
        const r = card.getBoundingClientRect();
        card.style.setProperty("--light-x", `${e.clientX - r.left}px`);
        card.style.setProperty("--light-y", `${e.clientY - r.top}px`);
        card.setAttribute("data-lit", "");
      }
      if (button && !button.hasAttribute("disabled")) {
        const r = button.getBoundingClientRect();
        button.style.setProperty("--mag-x", `${Math.max(-4, Math.min(4, (e.clientX - r.left - r.width / 2) * .12))}px`);
        button.style.setProperty("--mag-y", `${Math.max(-4, Math.min(4, (e.clientY - r.top - r.height / 2) * .18))}px`);
      }
    };
    const reveal = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        (entry.target as HTMLElement).dataset.motion = "visible";
        reveal.unobserve(entry.target);
      });
    }, { threshold: .08 });
    const scan = (node: Element) => {
      const selector = '[data-slot="card"], [data-reveal-item], [data-formation-item]';
      const cards = [...(node.matches(selector) ? [node] : []), ...node.querySelectorAll(selector)];
      cards.forEach((el, i) => {
        const item = el as HTMLElement;
        if (item.dataset.motion || reduced.matches || item.getBoundingClientRect().top < innerHeight) return;
        item.dataset.motion = "pending";
        item.style.setProperty("--reveal-delay", `${(i % 6) * 55}ms`);
        reveal.observe(item);
      });
    };
    scan(root);
    const mutations = new MutationObserver((records) => records.forEach((record) => record.addedNodes.forEach((node) => {
      if (node instanceof Element) scan(node);
    })));
    mutations.observe(root, { childList: true, subtree: true });
    const motionChange = () => {
      clear();
      if (reduced.matches) root.querySelectorAll<HTMLElement>('[data-motion="pending"]').forEach((el) => {
        reveal.unobserve(el); el.dataset.motion = "visible";
      });
    };
    root.addEventListener("pointermove", move, { passive: true });
    root.addEventListener("pointerleave", clear);
    reduced.addEventListener("change", motionChange);
    return () => {
      clear(); mutations.disconnect(); reveal.disconnect();
      root.removeEventListener("pointermove", move); root.removeEventListener("pointerleave", clear);
      reduced.removeEventListener("change", motionChange);
      root.querySelectorAll<HTMLElement>("[data-motion]").forEach((el) => { delete el.dataset.motion; el.style.removeProperty("--reveal-delay"); });
    };
  }, []);
  return null;
}
