"use client";

import LiquidGlass from "liquid-glass-react";
import { useSkin } from "@/components/skin-context";
import { cn } from "@/lib/utils";

// 静态玻璃不跟鼠标抖动：传固定的鼠标坐标，库内部就不会挂 mousemove 监听、也不会每帧重渲染
const STATIC_MOUSE = { x: 0, y: 0 };

type LiquidBackdropProps = {
  className?: string;
  cornerRadius?: number;
  mode?: "standard" | "polar" | "prominent" | "shader";
  displacementScale?: number;
  blurAmount?: number;
  saturation?: number;
  aberrationIntensity?: number;
  overLight?: boolean;
};

/**
 * 液态玻璃材质背景层（rdev/liquid-glass-react）。
 *
 * 液态玻璃皮肤下，在任意 position: relative 的容器里铺一层真实的 <LiquidGlass>：
 * SVG 位移折射（feDisplacementMap）+ 背景模糊 + 边缘色散 + 屏幕/叠加高光描边。
 * 圆角继承宿主元素，宽高跟随宿主容器；其他两种皮肤下返回 null，不产生任何 DOM，
 * 所以默认水墨与水墨新版完全不受影响。容器内其余内容需置于更上层（见 globals.css 的 .lg-layer 规则）。
 */
export function LiquidBackdrop({
  className,
  cornerRadius = 999,
  mode = "standard",
  displacementScale = 20,
  blurAmount = 0.22,
  saturation = 155,
  aberrationIntensity = 1.2,
  overLight = false,
}: LiquidBackdropProps) {
  const skin = useSkin();
  if (skin !== "glass") return null;
  return (
    <div aria-hidden className={cn("lg-layer", className)}>
      <LiquidGlass
        className="lg-surface"
        style={{ position: "absolute", top: "50%", left: "50%", width: "100%", height: "100%" }}
        cornerRadius={cornerRadius}
        padding="0"
        displacementScale={displacementScale}
        blurAmount={blurAmount}
        saturation={saturation}
        aberrationIntensity={aberrationIntensity}
        elasticity={0}
        overLight={overLight}
        mode={mode}
        globalMousePos={STATIC_MOUSE}
        mouseOffset={STATIC_MOUSE}
      >
        {null}
      </LiquidGlass>
    </div>
  );
}
