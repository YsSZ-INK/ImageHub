"use client";

import { createContext, useContext } from "react";
import type { SkinId } from "@/lib/skin";

// 皮肤上下文：由根布局（服务端读 cookie）把当前皮肤传给整棵客户端树，
// 这样首屏服务端渲染就能直接按皮肤输出对应结构（液态玻璃的 <LiquidGlass> 图层等），不会闪一下再切换。
const SkinContext = createContext<SkinId>("ink");

export function SkinProvider({ skin, children }: { skin: SkinId; children: React.ReactNode }) {
  return <SkinContext.Provider value={skin}>{children}</SkinContext.Provider>;
}

export function useSkin(): SkinId {
  return useContext(SkinContext);
}
