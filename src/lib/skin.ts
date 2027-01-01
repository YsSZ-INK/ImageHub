// 内置皮肤标识：
// - ink = 水墨（原有样式）
// - ink2 = 水墨新版（DawnUI 风格的工作空间布局）
// - glass = 液态玻璃（由 rdev/liquid-glass-react 驱动的液态玻璃工作台）
// 皮肤保存在 cookie（skin=ink / ink2 / glass），由根布局写到 <html data-skin="...">，样式按该属性隔离，互不影响。
// 未写入 cookie 的用户跟随「站点默认皮肤」（在站点设置里由超级管理员选择，存于 Setting 表 defaultSkin）。

export type SkinId = "ink" | "ink2" | "glass";

export const SKIN_COOKIE = "skin";

export const SKIN_LABELS: Record<SkinId, string> = {
  ink: "水墨",
  ink2: "水墨新版",
  glass: "液态玻璃",
};

export function isSkinId(value: unknown): value is SkinId {
  return value === "ink" || value === "ink2" || value === "glass";
}

// 当前页面实际生效的皮肤（仅在浏览器端调用）
export function currentSkinNow(): SkinId {
  if (typeof document === "undefined") return "ink";
  const skin = document.documentElement.dataset.skin;
  return skin === "ink2" || skin === "glass" ? skin : "ink";
}

// 用户是否显式选择过皮肤（是否写过 skin cookie）
export function hasSkinCookie(): boolean {
  if (typeof document === "undefined") return false;
  return new RegExp(`(?:^|;\\s*)${SKIN_COOKIE}=`).test(document.cookie);
}

// 当前页面是否使用新版骨架（水墨新版 / 液态玻璃）：
// 控制台动效、渐进图、渐入画廊、可展开卡片等按此启用，默认水墨保持原样
export function isInk2Now(): boolean {
  return currentSkinNow() !== "ink";
}

// 写入皮肤 cookie（一年有效，同站路径）
export function setSkinCookie(skin: SkinId) {
  if (typeof document === "undefined") return;
  document.cookie = `${SKIN_COOKIE}=${skin}; path=/; max-age=31536000; samesite=lax`;
}
