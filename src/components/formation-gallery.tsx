"use client";

import { Component, createRef, type ReactNode } from "react";
import { isInk2Now } from "@/lib/skin";

// Adapted from DawnUI Formation Switch. Copyright (c) 2026 清晨方白晓.
// License notice: THIRD_PARTY_NOTICES.md
type Props = { layout: "grid" | "waterfall"; children: ReactNode };
type Snapshot = Map<string, DOMRect>;

export class FormationGallery extends Component<Props, Record<string, never>, Snapshot | null> {
  private root = createRef<HTMLDivElement>();
  private animations: Animation[] = [];

  private tiles() {
    return Array.from(this.root.current?.querySelectorAll<HTMLElement>("[data-formation-item]") ?? []);
  }

  getSnapshotBeforeUpdate(prev: Props): Snapshot | null {
    if (prev.layout === this.props.layout) return null;
    return new Map(this.tiles().map((tile) => [tile.dataset.formationItem!, tile.getBoundingClientRect()]));
  }

  componentDidUpdate(_prev: Props, _state: Record<string, never>, before: Snapshot | null) {
    if (!before) return;
    this.stop();
    if (!isInk2Now()) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    this.tiles().forEach((tile, index) => {
      const old = before.get(tile.dataset.formationItem!);
      const next = tile.getBoundingClientRect();
      if (!old || !next.width || !next.height || !tile.animate) return;
      const x = old.x - next.x;
      const y = old.y - next.y;
      const sx = old.width / next.width;
      const sy = old.height / next.height;
      const arc = index % 2 ? 12 : -12;
      const animation = tile.animate([
        { transformOrigin: "top left", transform: `translate(${x}px, ${y}px) scale(${sx}, ${sy})` },
        { transformOrigin: "top left", transform: `translate(${x / 2 + arc}px, ${y / 2}px) scale(${(sx + 1) / 2}, ${(sy + 1) / 2})`, offset: 0.5 },
        { transformOrigin: "top left", transform: "none" },
      ], { duration: 420, delay: Math.min(index, 8) * 22, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "backwards" });
      this.animations.push(animation);
    });
  }

  private stop() {
    this.animations.forEach((animation) => animation.cancel());
    this.animations = [];
  }

  componentWillUnmount() { this.stop(); }

  render() { return <div ref={this.root}>{this.props.children}</div>; }
}
