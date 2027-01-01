"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { Images, Menu, LogOut, BookOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { SkinSwitcher } from "@/components/skin-switcher";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AvatarFallbackIcon } from "@/components/avatar";
import { NotificationBell } from "@/components/notification-bell";
import { GlassDock } from "@/components/side-nav";
import { LiquidBackdrop } from "@/components/liquid-glass-ui";
import { isSuper } from "@/lib/roles";
import type { SkinId } from "@/lib/skin";

export type NavGroup = {
  label: string;
  items: { href: string; label: string; icon: string }[];
};

type Props = {
  siteName: string;
  user: { name: string; role: string; avatarUrl: string | null };
  navGroups: NavGroup[];
  // 站点默认皮肤（未单独选择过主题的访客使用；超级管理员可在调色板菜单里修改）
  defaultSkin: SkinId;
};

/** 深色顶栏：左站名 / 中当前页标题 / 右用户菜单（标题由路径在 navGroups 中匹配）。
 *  水墨新版皮肤下切换为浅色毛玻璃顶栏 + 居中玻璃 Dock（全部由 globals.css 按 data-skin 控制）。 */
export function ConsoleTopBar({ siteName, user, navGroups, defaultSkin }: Props) {
  const pathname = usePathname();

  const flat = navGroups.flatMap((g) => g.items);
  const matched = flat.find((i) => i.href === pathname)
    ?? flat.filter((i) => pathname.startsWith(i.href)).sort((a, b) => b.href.length - a.href.length)[0];
  const title = matched?.label ?? "";

  async function logout() {
    // 走整页跳转式退出：即使客户端路由卡住，也能真正发出退出请求并回到登录页
    try {
      await signOut({ callbackUrl: "/" });
    } catch {
      window.location.assign("/");
    }
  }

  return (
    <header className="workspace-topbar sticky top-0 z-40 bg-stone-900 text-stone-50">
      <div className="workspace-topbar-row flex h-12 items-center justify-between px-4 md:px-6">
        <div className="workspace-brand-cluster relative flex items-center gap-2">
          {/* 液态玻璃皮肤：品牌区与右侧操作区各一枚胶囊玻璃（由库组件渲染，其他皮肤不产生节点） */}
          <LiquidBackdrop cornerRadius={999} displacementScale={20} blurAmount={0.24} saturation={155} aberrationIntensity={1.2} />
          <Link href="/gallery" className="workspace-brand flex items-center gap-2 font-bold">
            <span className="workspace-brand-mark"><Images className="size-5" /></span>
            <Images className="workspace-brand-plain h-5 w-5" />
            <span className="hidden font-display text-base tracking-wide sm:inline">{siteName}</span>
          </Link>
          {/* 文档入口：默认指向项目文档站 */}
          <a
            href="https://imghub.inskl.com"
            target="_blank"
            rel="noreferrer"
            className="workspace-doc-link flex items-center gap-1 rounded-md border border-stone-700 px-2 py-1 text-xs text-stone-300 transition-colors hover:border-stone-500 hover:text-stone-50"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">文档</span>
          </a>
        </div>
        <span className="topbar-title absolute left-1/2 hidden -translate-x-1/2 text-sm font-medium tracking-wide sm:inline">
          {title}
        </span>
        <div className="workspace-dock-wrap">
          <GlassDock items={flat.filter((i) => ["/gallery", "/images", "/albums", "/feed", "/settings"].includes(i.href))} />
        </div>
        <div className="topbar-actions relative flex items-center gap-1">
          <LiquidBackdrop cornerRadius={999} displacementScale={20} blurAmount={0.24} saturation={155} aberrationIntensity={1.2} />
          <SkinSwitcher defaultSkin={defaultSkin} canManageDefault={isSuper(user.role)} />
          <ThemeToggle />
          {/* 通知铃铛：贴在头像左侧，未读数红点实时显示 */}
          <NotificationBell />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="gap-2 text-stone-50 hover:bg-stone-800 hover:text-stone-50">
                <AvatarFallbackIcon name={user.name} url={user.avatarUrl} size={24} />
                <span className="hidden max-w-28 truncate sm:inline">{user.name}</span>
                <Menu className="h-4 w-4 sm:hidden" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <div className="px-2 py-1.5 text-xs text-muted-foreground truncate">{user.name}</div>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={logout} className="text-destructive">
                <LogOut className="mr-2 h-4 w-4" /> 退出登录
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
