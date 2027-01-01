"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * 行内重命名输入框：点重命名图标后就地编辑，不再弹窗。
 * - variant="overlay"：叠在图片底部（默认水墨皮肤，信息条不显示文件名时用）
 * - variant="inline"：替换卡片信息条里的文件名，原位编辑
 * - 自动聚焦并选中主文件名（不含扩展名），输入即替换；Ctrl+A 可全选
 * - Enter 或失焦保存，Esc 取消；保存中显示转圈并锁定输入
 * - 只修改数据库里的文件名（列表显示、下载与分享片段跟着变），不动存储里的文件本体
 */
export function InlineRenameInput({
  image,
  onDone,
  variant = "overlay",
  className,
}: {
  image: { id: string; filename: string };
  // saved 有值表示已保存新文件名，父组件据此刷新列表；无值表示取消/未改动
  onDone: (saved?: { id: string; filename: string }) => void;
  variant?: "overlay" | "inline";
  className?: string;
}) {
  const [name, setName] = useState(image.filename);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // 防重入：Enter 保存后输入框卸载前还会触发一次 blur，Esc 取消后也可能触发 blur
  const settledRef = useRef(false);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    const dot = image.filename.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : image.filename.length);
  }, [image.id, image.filename]);

  async function commit() {
    if (settledRef.current || saving) return;
    const next = name.trim();
    if (!next) {
      toast.error("文件名不能为空");
      inputRef.current?.focus();
      return;
    }
    if (next.length > 200) {
      toast.error("文件名最长 200 个字符");
      inputRef.current?.focus();
      return;
    }
    if (next === image.filename) {
      settledRef.current = true;
      onDone();
      return;
    }
    settledRef.current = true;
    setSaving(true);
    try {
      const res = await fetch(`/api/images/${image.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: next }),
      });
      const json = await res.json();
      if (!json.ok) {
        toast.error(json.error ?? "重命名失败");
        settledRef.current = false;
        setSaving(false);
        requestAnimationFrame(() => inputRef.current?.focus());
        return;
      }
      toast.success("已重命名", { description: next });
      onDone({ id: image.id, filename: next });
    } catch {
      toast.error("网络错误，请稍后再试");
      settledRef.current = false;
      setSaving(false);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }

  function cancel() {
    if (settledRef.current) return;
    settledRef.current = true;
    onDone();
  }

  const inline = variant === "inline";

  return (
    <div
      className={cn(
        inline
          ? "workspace-image-rename relative flex w-full items-center gap-1"
          : "absolute inset-x-2 bottom-2 z-20 flex items-center gap-1 rounded-lg border border-border bg-background/95 px-2 py-1.5 shadow-md backdrop-blur-sm",
        className
      )}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <input
        ref={inputRef}
        name="filename"
        value={name}
        disabled={saving}
        maxLength={200}
        aria-label="新的文件名"
        spellCheck={false}
        className={cn(
          "min-w-0 flex-1 bg-transparent outline-none disabled:opacity-60",
          inline
            ? "h-9 rounded-lg border border-seal/60 bg-background/90 px-2.5 text-sm leading-none font-semibold shadow-[0_0_0_3px_hsl(var(--seal)/0.14)]"
            : "text-sm leading-5"
        )}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void commit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            cancel();
          }
        }}
        onBlur={() => {
          if (!settledRef.current) void commit();
        }}
      />
      {saving ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" /> : null}
    </div>
  );
}
