import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Toaster } from "sonner";
import { getSettings } from "@/lib/settings";
import { SKIN_COOKIE, isSkinId, type SkinId } from "@/lib/skin";
import { SkinProvider } from "@/components/skin-context";
import "./globals.css";

// 全站需登录，禁止构建期静态预渲染（避免构建环境访问数据库）
export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSettings();
  // 全站需登录，不做公开 SEO，仅保留站点级基础元数据
  return {
    title: { default: settings.siteName, template: `%s · ${settings.siteName}` },
    description: "私有图床与画廊",
    robots: { index: false, follow: false },
  };
}

// 首屏前置脚本：恢复深色偏好与用户导入的自定义主题（在首帧绘制前注入样式，避免闪色）
const themeScript = `(function(){try{
var t=localStorage.getItem('theme');
if(t==='dark'||(!t&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.classList.add('dark')}
var ct=localStorage.getItem('console-theme');
if(ct){
  var o=JSON.parse(ct),css='';
  var put=function(sel,m){if(!m)return;var ks=Object.keys(m);if(!ks.length)return;css+=sel+'{'+ks.map(function(k){return k+':'+m[k]}).join(';')+'}'};
  put(':root:not(.dark)',o.light);
  put('html.dark',o.dark);
  if(css){var st=document.createElement('style');st.id='custom-theme';st.textContent=css;document.head.appendChild(st)}
}
}catch(e){}})()`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // 内置皮肤：优先取用户显式选择的 cookie（skin=ink / ink2 / glass）；
  // 没有 cookie 时跟随「站点默认皮肤」（站点设置里的 defaultSkin，由超级管理员选择）
  const [cookieStore, settings] = await Promise.all([cookies(), getSettings()]);
  const rawSkin = cookieStore.get(SKIN_COOKIE)?.value;
  const skin: SkinId = isSkinId(rawSkin) ? rawSkin : settings.defaultSkin;
  return (
    <html lang="zh-CN" data-skin={skin} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-screen antialiased">
        <SkinProvider skin={skin}>{children}</SkinProvider>
        <Toaster position="top-center" richColors />
      </body>
    </html>
  );
}
