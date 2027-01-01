// 自定义主题：用户从本机导入一份主题文件（JSON、CSS 或 zip 压缩包，包内含 .json / .css 主题文件），
// 覆盖站点的 shadcn CSS 变量。
// 只保存在当前浏览器的 localStorage，并注入一段 <style id="custom-theme">，不改服务端与其它用户。
// 主题文件结构（JSON）：
//   { "name": "海洋", "light": { "primary": "214 76% 52%" }, "dark": { "primary": "212 88% 64%" } }
// 也兼容扁平写法 { "name": "海洋", "primary": "214 76% 52%" } 或 "variables": {...}；
// CSS 文件则取 :root / html 块作为亮色、.dark 块作为暗色里的 --变量。

export type ThemeVars = Record<string, string>;

export type CustomTheme = {
  name: string;
  light: ThemeVars;
  dark?: ThemeVars;
};

export const THEME_STORAGE_KEY = "console-theme";
const STYLE_ID = "custom-theme";

// 变量名统一成 --xxx；只允许字母数字与连字符，防止写出选择器或其它 CSS 语法
function normalizeVarName(raw: string): string | null {
  const k = raw.trim().replace(/^--/, "").toLowerCase();
  if (!/^[a-z0-9-]+$/.test(k)) return null;
  return `--${k}`;
}

// 变量值禁止 ; { } < > 等能跳出声明的字符，并限制长度
function sanitizeValue(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  if (!v || v.length > 200 || /[;{}<>]/.test(v)) return null;
  return v;
}

function normalizeVars(input: unknown): ThemeVars {
  const out: ThemeVars = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const name = normalizeVarName(k);
    const value = sanitizeValue(v);
    if (name && value) out[name] = value;
  }
  return out;
}

// 从 CSS 文本里抽 --变量：含 .dark 的块算暗色，:root / html / body 块算亮色
function parseCss(text: string, name: string): CustomTheme {
  const light: ThemeVars = {};
  const dark: ThemeVars = {};
  const blockRe = /([^{}]+)\{([^{}]*)\}/g;
  let block: RegExpExecArray | null;
  while ((block = blockRe.exec(text))) {
    const selector = block[1].toLowerCase();
    const body = block[2];
    const isDark = selector.includes(".dark");
    const isLight = !isDark && /(:root|\bhtml\b|\bbody\b)/.test(selector);
    if (!isDark && !isLight) continue;
    const declRe = /--([a-z0-9-]+)\s*:\s*([^;}]+)/gi;
    let decl: RegExpExecArray | null;
    while ((decl = declRe.exec(body))) {
      const name2 = normalizeVarName(decl[1]);
      const value = sanitizeValue(decl[2]);
      if (!name2 || !value) continue;
      if (isDark) dark[name2] = value;
      else light[name2] = value;
    }
  }
  if (!Object.keys(light).length) throw new Error("主题文件里没有可用的 --变量 定义");
  return { name, light, dark: Object.keys(dark).length ? dark : undefined };
}

// 解析用户导入的主题文件（JSON 或 CSS）；格式不对时抛出中文错误提示
export function parseThemeFile(text: string, fallbackName: string): CustomTheme {
  const raw = text.trim();
  if (!raw) throw new Error("主题文件是空的");
  if (!raw.startsWith("{")) return parseCss(raw, fallbackName.replace(/\.(css|json)$/i, ""));

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("主题文件不是合法的 JSON 或 CSS");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("主题文件格式不正确");
  const obj = data as Record<string, unknown>;
  const name =
    typeof obj.name === "string" && obj.name.trim() ? obj.name.trim().slice(0, 40) : fallbackName.replace(/\.(css|json)$/i, "");

  // 亮色：优先 light / variables；都没有就把除 name、dark、darkVariables 之外的字段当成变量
  const lightSource =
    obj.light ?? obj.variables ?? Object.fromEntries(Object.entries(obj).filter(([k]) => !["name", "dark", "darkvariables"].includes(k.toLowerCase())));
  const light = normalizeVars(lightSource);
  if (!Object.keys(light).length) throw new Error("主题文件里没有可用的颜色变量");

  const dark = normalizeVars(obj.dark ?? obj.darkVariables);
  return { name, light, dark: Object.keys(dark).length ? dark : undefined };
}

// ===== 压缩包（zip）支持 =====
// 不引第三方依赖：手写一个精简 zip 读取（只读中央目录 + stored/deflate 两种压缩方式），
// 解压用浏览器 / Node 原生 DecompressionStream('deflate-raw')。

function u16(b: Uint8Array, i: number) {
  return b[i] | (b[i + 1] << 8);
}
function u32(b: Uint8Array, i: number) {
  return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
}
function isZip(bytes: Uint8Array) {
  // PK\x03\x04 本地文件头 / PK\x05\x06 空包 / PK\x07\x08 分卷
  return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5 || bytes[2] === 7);
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("当前浏览器不支持解压 zip，请改用 JSON / CSS 主题文件");
  }
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// 从 zip 里挑出主题定义文件：优先根目录的 theme.json / theme.css，其次第一个 .json / .css（跳过 __MACOSX 与隐藏文件）
function pickThemeEntries(bytes: Uint8Array): { name: string; method: number; compSize: number; localOffset: number }[] {
  // 找中央目录结束记录（EOCD），签名 0x06054b50，从尾部往前扫（注释最长 65535 字节）
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (u32(bytes, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("不是有效的 zip 压缩包");
  const total = u16(bytes, eocd + 10);
  let pos = u32(bytes, eocd + 16);
  const decoder = new TextDecoder();
  const entries: { name: string; method: number; compSize: number; localOffset: number }[] = [];
  for (let i = 0; i < total && pos + 46 <= bytes.length; i++) {
    if (u32(bytes, pos) !== 0x02014b50) break;
    const method = u16(bytes, pos + 10);
    const compSize = u32(bytes, pos + 20);
    const nameLen = u16(bytes, pos + 28);
    const extraLen = u16(bytes, pos + 30);
    const commentLen = u16(bytes, pos + 32);
    const localOffset = u32(bytes, pos + 42);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/") || name.startsWith("__MACOSX/") || name.split("/").some((seg) => seg.startsWith("."))) continue;
    if (!/\.(json|css)$/i.test(name)) continue;
    entries.push({ name, method, compSize, localOffset });
  }
  // 根目录的 theme.* 排最前，其余保持原顺序
  entries.sort((a, b) => Number(b.name.toLowerCase().endsWith("theme.json") || b.name.toLowerCase().endsWith("theme.css")) - Number(a.name.toLowerCase().endsWith("theme.json") || a.name.toLowerCase().endsWith("theme.css")));
  return entries;
}

// 解析用户选中的主题文件：zip 压缩包（内含 theme.json / theme.css）或直接的 JSON / CSS 文本
export async function parseThemePackage(bytes: Uint8Array, filename: string): Promise<CustomTheme> {
  if (isZip(bytes)) {
    const entries = pickThemeEntries(bytes);
    if (!entries.length) throw new Error("压缩包里没有找到主题文件（需包含 .json 或 .css）");
    let lastErr: unknown = null;
    for (const entry of entries) {
      // 定位本地文件头，跳过它自己的文件名字段与扩展字段，拿到压缩数据
      if (u32(bytes, entry.localOffset) !== 0x04034b50) continue;
      const start = entry.localOffset + 30 + u16(bytes, entry.localOffset + 26) + u16(bytes, entry.localOffset + 28);
      const end = start + entry.compSize;
      if (end > bytes.length) continue;
      try {
        const raw = bytes.subarray(start, end);
        let data: Uint8Array;
        if (entry.method === 0) data = raw;
        else if (entry.method === 8) data = await inflateRaw(raw);
        else continue; // 其他压缩方式（如 zip 分卷、bzip2）不支持
        // 主题名兜底：theme.json / theme.css 这种通用文件名用压缩包名，其它用条目自己的文件名
        const base = entry.name.split("/").pop() ?? filename;
        const fallback = /^theme\.(json|css)$/i.test(base) ? filename.replace(/\.zip$/i, "") : base;
        return parseThemeFile(new TextDecoder().decode(data), fallback);
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error("压缩包里的主题文件解析失败");
  }
  return parseThemeFile(new TextDecoder().decode(bytes), filename);
}

// 应用到页面：注入 / 更新一段 <style>，亮色用 :root:not(.dark)、暗色用 html.dark，
// 这样深色模式照常工作（没有提供 dark 的主题在深色下仍用站点默认配色）
export function applyTheme(theme: CustomTheme | null) {
  if (typeof document === "undefined") return;
  let style = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!theme) {
    style?.remove();
    return;
  }
  const css: string[] = [];
  const put = (selector: string, vars?: ThemeVars) => {
    const entries = Object.entries(vars ?? {});
    if (entries.length) css.push(`${selector}{${entries.map(([k, v]) => `${k}:${v}`).join(";")}}`);
  };
  put(":root:not(.dark)", theme.light);
  put("html.dark", theme.dark);
  if (!style) {
    style = document.createElement("style");
    style.id = STYLE_ID;
    (document.head ?? document.documentElement).appendChild(style);
  }
  style.textContent = css.join("\n");
}

export function readStoredTheme(): CustomTheme | null {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<CustomTheme>;
    const light = normalizeVars(data.light);
    if (!Object.keys(light).length) return null;
    const dark = normalizeVars(data.dark);
    return {
      name: typeof data.name === "string" && data.name ? data.name : "自定义主题",
      light,
      dark: Object.keys(dark).length ? dark : undefined,
    };
  } catch {
    return null;
  }
}

export function writeStoredTheme(theme: CustomTheme | null) {
  try {
    if (theme) localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(theme));
    else localStorage.removeItem(THEME_STORAGE_KEY);
  } catch {
    // 隐私模式下无法持久化：仅当前页面生效
  }
}
