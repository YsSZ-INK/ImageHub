"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Check, Palette, RotateCcw, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  applyTheme,
  parseThemePackage,
  readStoredTheme,
  writeStoredTheme,
  type CustomTheme,
} from "@/lib/custom-theme";
import { isInk2Now, setSkinCookie, type SkinId } from "@/lib/skin";

/**
 * 控制台外观主题：
 * - 内置皮肤：「水墨」（默认）与「水墨新版」（水墨2 / DawnUI 工作台风格，样式按 html[data-skin="ink2"] 隔离）
 * - 另支持从本机导入自定义颜色主题（JSON / CSS / zip 压缩包），只保存在当前浏览器 localStorage
 */
const BUILTIN_SKINS: { id: SkinId; name: string; hint: string; dot: string }[] = [
  { id: "ink", name: "水墨", hint: "默认 · 宣纸与朱砂", dot: "bg-stone-800" },
  { id: "ink2", name: "水墨新版", hint: "新版 · 玻璃工作台", dot: "bg-seal" },
];

export function SkinSwitcher() {
  const [theme, setTheme] = useState<CustomTheme | null>(null);
  const [skin, setSkin] = useState<SkinId>("ink");
  const fileRef = useRef<HTMLInputElement | null>(null);

  // 整页加载时由 layout 的启动脚本提前应用（避免闪色），这里再同步一次状态
  useEffect(() => {
    const saved = readStoredTheme();
    setTheme(saved);
    applyTheme(saved);
    setSkin(isInk2Now() ? "ink2" : "ink");
  }, []);

  // 切换内置皮肤：写 cookie 后整页刷新，让服务端按 <html data-skin> 渲染对应皮肤
  function chooseSkin(next: SkinId) {
    if (next === skin) return;
    setSkinCookie(next);
    window.location.reload();
  }

  function clearCustomTheme() {
    setTheme(null);
    writeStoredTheme(null);
    applyTheme(null);
    toast.success(skin === "ink2" ? "已移除导入的主题，恢复当前皮肤默认配色" : "已恢复默认水墨主题");
  }

  async function onPickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // 清空 value：同一个文件改完再导入也能触发 change
    e.target.value = "";
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const next = await parseThemePackage(bytes, file.name);
      applyTheme(next);
      writeStoredTheme(next);
      setTheme(next);
      toast.success(`已导入主题「${next.name}」`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "主题文件解析失败");
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            aria-label="切换界面主题"
            title="界面主题"
            className="text-stone-50 hover:bg-stone-800 hover:text-stone-50"
          >
            <Palette className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <div className="px-2 py-1.5 text-xs text-muted-foreground">界面主题</div>
          <DropdownMenuSeparator />
          {BUILTIN_SKINS.map((s) => (
            <DropdownMenuItem key={s.id} onClick={() => chooseSkin(s.id)} className="gap-2">
              <span className={`h-3 w-3 shrink-0 rounded-full ring-1 ring-black/10 ${s.dot}`} />
              <span className="flex flex-col">
                <span>{s.name}</span>
                <span className="text-[0.6875rem] text-muted-foreground">{s.hint}</span>
              </span>
              {skin === s.id && !theme && <Check className="ml-auto h-4 w-4" />}
            </DropdownMenuItem>
          ))}
          {theme && (
            <DropdownMenuItem onClick={() => applyTheme(theme)} className="gap-2">
              <span className="h-3 w-3 shrink-0 rounded-full bg-primary ring-1 ring-black/10" />
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{theme.name}</span>
                <span className="text-[0.6875rem] text-muted-foreground">本机导入 · 仅当前浏览器生效</span>
              </span>
              <Check className="ml-auto h-4 w-4" />
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => fileRef.current?.click()} className="gap-2">
            <Upload className="h-4 w-4" />
            <span className="flex flex-col">
              <span>导入主题…</span>
              <span className="text-[0.6875rem] text-muted-foreground">支持 JSON / CSS / zip 压缩包</span>
            </span>
          </DropdownMenuItem>
          {theme && (
            <DropdownMenuItem onClick={clearCustomTheme} className="gap-2">
              <RotateCcw className="h-4 w-4" />
              移除导入的主题
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={fileRef}
        type="file"
        accept=".json,.css,.zip,application/json,text/css,application/zip,application/x-zip-compressed"
        className="hidden"
        onChange={onPickFile}
      />
    </>
  );
}
