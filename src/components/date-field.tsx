"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";import { cn } from "@/lib/utils";

type Seg = { y: string; m: string; d: string };

const KEYS = ["y", "m", "d"] as const;
const WEEK = ["一", "二", "三", "四", "五", "六", "日"];
const pad = (n: number) => String(n).padStart(2, "0");
const fmt = (s: Seg) => (s.y && s.m && s.d ? `${s.y}-${s.m}-${s.d}` : "");

function valid(s: Seg): boolean {
  if (s.y.length !== 4 || s.m.length !== 2 || s.d.length !== 2) return false;
  const y = Number(s.y), mo = Number(s.m), d = Number(s.d);
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(y, mo, 0).getDate();
}

// 分段输入的错误提示：月份越界 / 该月没有这一天 / 年份过早，返回 null 表示没问题
function segError(s: Seg): string | null {
  if (!s.y && !s.m && !s.d) return null;
  if (s.y.length === 4 && (Number(s.y) < 1900 || Number(s.y) > 2999)) return "年份需在 1900–2999 之间";
  if (s.m.length === 2 && (Number(s.m) < 1 || Number(s.m) > 12)) return "月份需在 01–12 之间";
  if (s.m.length === 2 && s.d.length === 2) {
    const max = new Date(Number(s.y || 2000), Number(s.m), 0).getDate();
    if (Number(s.d) < 1 || Number(s.d) > max) return `该月只有 ${max} 天`;
  }
  return null;
}

// 自定义分段日期输入：年 / 月 / 日 三段，点击某段后逐位键入数字，输满自动跳下一段。
// showPicker 时点进输入框即弹出月历面板（也可直接把日期敲进去），不额外占一个图标按钮；
// 面板在选中日期或敲满合法日期后自动收起。
export function DateField({
  value,
  onChange,
  className,
  showPicker = false,
  invalid = false,
  onError,
  onEnter,
}: {
  value: string; // YYYY-MM-DD，空串表示未选
  onChange: (v: string) => void;
  className?: string;
  // 是否附带日历面板：点进输入框弹出，保留键盘输入；输满合法日期后自动收起
  showPicker?: boolean;
  // 错误态（红框）：由外部根据 onError 的结果传入
  invalid?: boolean;
  // 输入过程中发现非法（月份越界、2 月 30 日等）时回调提示文案，合法或清空时为 null
  onError?: (msg: string | null) => void;
  // 在任一输入段按回车时触发，用于「回车立即筛选」
  onEnter?: () => void;
}) {
  const [seg, setSeg] = useState<Seg>(() =>
    value ? { y: value.slice(0, 4), m: value.slice(5, 7), d: value.slice(8, 10) } : { y: "", m: "", d: "" }
  );
  const [focus, setFocus] = useState(-1);
  const emitted = useRef<string | null>(null);
  const refs = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)];

  // 月历面板：open 控制显隐，cursor 为当前查看的年月（m 为 1-12）
  const boxRef = useRef<HTMLDivElement>(null);
  const now = new Date();
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState({ y: now.getFullYear(), m: now.getMonth() + 1 });

  // 外部值变化（快捷区间 / 清除按钮）→ 重建分段
  useEffect(() => {
    if (emitted.current === value) return;
    setSeg(value ? { y: value.slice(0, 4), m: value.slice(5, 7), d: value.slice(8, 10) } : { y: "", m: "", d: "" });
    onError?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // 打开面板时把视图定位到当前值（没有则回到今天所在月份）
  useEffect(() => {
    if (!open) return;
    const base = value ? new Date(`${value}T00:00:00`) : new Date();
    if (!Number.isNaN(base.getTime())) setCursor({ y: base.getFullYear(), m: base.getMonth() + 1 });
  }, [open, value]);

  // 点面板外部自动收起
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function setSegAt(i: number, digits: string) {
    const next = { ...seg, [KEYS[i]]: digits };
    setSeg(next);
    onError?.(segError(next));
    if (valid(next)) {
      const v = fmt(next);
      emitted.current = v;
      onChange(v);
      setOpen(false); // 日期已输入完整：收起面板，不挡视线
    }
  }

  function onInput(i: number, raw: string) {
    const maxLen = i === 0 ? 4 : 2;
    const clipped = raw.replace(/\D/g, "").slice(0, maxLen);
    setSegAt(i, clipped);
    // 段满（年 4 位 / 月日 2 位）自动跳到下一段
    if (clipped.length === maxLen && i < 2) refs[i + 1].current?.focus();
  }

  function onKeyDown(i: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      // 回车立即筛选：不依赖输满自动触发，输入框内任意位置按回车都生效
      e.preventDefault();
      setOpen(false);
      onEnter?.();
    } else if (e.key === "Backspace" && e.currentTarget.value === "" && i > 0) {
      e.preventDefault();
      refs[i - 1].current?.focus();
      const prev = seg[KEYS[i - 1]];
      if (prev) setSegAt(i - 1, prev.slice(0, -1));
    } else if (e.key === "ArrowLeft" && i > 0) {
      e.preventDefault();
      refs[i - 1].current?.focus();
    } else if (e.key === "ArrowRight" && i < 2) {
      e.preventDefault();
      refs[i + 1].current?.focus();
    }
  }

  // 面板里点日期：写回并收起（同步三段显示，否则只更新外部值、输入框仍是空的）
  function pick(y: number, m: number, d: number) {
    const v = `${y}-${pad(m)}-${pad(d)}`;
    setSeg({ y: String(y), m: pad(m), d: pad(d) });
    emitted.current = v;
    onChange(v);
    onError?.(null);
    setOpen(false);
  }

  function moveMonth(delta: number) {
    setCursor((c) => {
      const m = c.m + delta;
      if (m < 1) return { y: c.y - 1, m: 12 };
      if (m > 12) return { y: c.y + 1, m: 1 };
      return { y: c.y, m };
    });
  }

  const segCls = (i: number) =>
    cn(
      "h-full w-9 bg-transparent text-center text-base tabular-nums outline-none placeholder:text-muted-foreground/50",
      i === 0 && "w-14"
    );

  // 月历网格：周一为首列，首尾补空格对齐
  const firstWeekday = (new Date(cursor.y, cursor.m - 1, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(cursor.y, cursor.m, 0).getDate();
  const cells: (number | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  return (
    <div ref={boxRef} className="relative">
      <div
        className={cn(
          "inline-flex h-11 items-center gap-0.5 rounded-md border border-border bg-background/60 px-2 shadow-sm backdrop-blur-sm transition-all hover:border-foreground/25",
          focus >= 0 && "border-ring ring-2 ring-ring/25",
          invalid && "border-destructive ring-2 ring-destructive/30",
          className
        )}
        // 点进输入框即弹出日历面板（不再单独占用一个日历图标按钮）
        onMouseDown={() => showPicker && setOpen(true)}
      >
        <input
          ref={refs[0]}
          name="date-year"
          className={segCls(0)}
          inputMode="numeric"
          placeholder="年"
          value={seg.y}
          onFocus={(e) => { setFocus(0); e.currentTarget.select(); }}
          onBlur={() => setFocus(-1)}
          onChange={(e) => onInput(0, e.target.value)}
          onKeyDown={(e) => onKeyDown(0, e)}
          aria-label="年"
        />
        <span className="text-muted-foreground">/</span>
        <input
          ref={refs[1]}
          name="date-month"
          className={segCls(1)}
          inputMode="numeric"
          placeholder="月"
          value={seg.m}
          onFocus={(e) => { setFocus(1); e.currentTarget.select(); }}
          onBlur={() => setFocus(-1)}
          onChange={(e) => onInput(1, e.target.value)}
          onKeyDown={(e) => onKeyDown(1, e)}
          aria-label="月"
        />
        <span className="text-muted-foreground">/</span>
        <input
          ref={refs[2]}
          name="date-day"
          className={segCls(2)}
          inputMode="numeric"
          placeholder="日"
          value={seg.d}
          onFocus={(e) => { setFocus(2); e.currentTarget.select(); }}
          onBlur={() => setFocus(-1)}
          onChange={(e) => onInput(2, e.target.value)}
          onKeyDown={(e) => onKeyDown(2, e)}
          aria-label="日"
        />
      </div>

      {showPicker && open && (
        <div className="absolute left-0 top-full z-50 mt-1 w-[17rem] rounded-xl border border-border bg-popover p-2 text-sm shadow-2xl">
          <div className="mb-1 flex items-center justify-between px-0.5">
            <button
              type="button"
              className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label="上一月"
              onClick={() => moveMonth(-1)}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-sm font-medium tabular-nums">
              {cursor.y} 年 {cursor.m} 月
            </span>
            <button
              type="button"
              className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              aria-label="下一月"
              onClick={() => moveMonth(1)}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-7 text-center text-[0.6875rem] text-muted-foreground">
            {WEEK.map((w) => (
              <span key={w} className="py-1">
                {w}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {cells.map((d, i) => {
              if (d === null) return <span key={`e${i}`} />;
              const v = `${cursor.y}-${pad(cursor.m)}-${pad(d)}`;
              const selected = value === v;
              const isToday = todayStr === v;
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => pick(cursor.y, cursor.m, d)}
                  className={cn(
                    "h-8 rounded-md text-center tabular-nums transition-colors",
                    selected
                      ? "bg-primary text-primary-foreground hover:bg-primary/90"
                      : "hover:bg-muted",
                    !selected && isToday && "ring-1 ring-ring/60"
                  )}
                >
                  {d}
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 flex items-center justify-between border-t border-border/60 px-0.5 pt-1.5">
            <button
              type="button"
              className="rounded px-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
              onClick={() => {
                const now2 = new Date();
                setCursor({ y: now2.getFullYear(), m: now2.getMonth() + 1 });
                pick(now2.getFullYear(), now2.getMonth() + 1, now2.getDate());
              }}
            >
              今天
            </button>
            <button
              type="button"
              className="rounded px-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
              onClick={() => {
                emitted.current = "";
                setSeg({ y: "", m: "", d: "" });
                onChange("");
                setOpen(false);
              }}
            >
              清除
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
