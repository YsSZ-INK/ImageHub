// 内置皮肤标识：ink = 水墨（默认，原有样式）；ink2 = 水墨新版（DawnUI 风格的工作空间布局）。
// 皮肤保存在 cookie（skin=ink2），由根布局写到 <html data-skin="ink2">，样式按该属性隔离，互不影响。

export type SkinId = "ink" | "ink2";

export const SKIN_COOKIE = "skin";

// 当前页面是否处于「水墨新版」（仅在浏览器端调用）
export function isInk2Now(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.skin === "ink2";
}

// 写入皮肤 cookie（一年有效，同站路径）
export function setSkinCookie(skin: SkinId) {
  if (typeof document === "undefined") return;
  document.cookie = `${SKIN_COOKIE}=${skin}; path=/; max-age=31536000; samesite=lax`;
}
