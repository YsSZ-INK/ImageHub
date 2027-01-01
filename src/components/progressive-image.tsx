"use client";

import { useEffect, useState, type ComponentProps } from "react";
import { isInk2Now } from "@/lib/skin";

// Adapted from DawnUI Blur-up Image. Copyright (c) 2026 清晨方白晓.
// License notice: THIRD_PARTY_NOTICES.md
// 仅在「水墨新版」皮肤下启用模糊占位 + 渐显动画；默认水墨皮肤渲染普通 img，保持原样。
export function ProgressiveImage({ placeholder, ...props }: ComponentProps<"img"> & { placeholder: string }) {
  const [loaded, setLoaded] = useState(false);
  const [ink2, setInk2] = useState(false);
  useEffect(() => setInk2(isInk2Now()), []);
  if (!ink2) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img {...props} />;
  }
  return (
    <span className="progressive-image">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={placeholder} alt="" aria-hidden="true" width={props.width} height={props.height} loading={props.loading} className="progressive-placeholder" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img {...props} data-loaded={loaded ? "true" : "false"} onLoad={(event) => { setLoaded(true); props.onLoad?.(event); }} />
    </span>
  );
}
