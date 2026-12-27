import { NextResponse } from "next/server";
import { ZodError } from "zod";

// 统一业务错误
export class AppError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

// BigInt 字段（文件字节数 size 等）不能直接 JSON.stringify，会在序列化时抛 TypeError。
// API 出口统一转 number：字节数量级远小于 2^53，不会丢精度
function jsonBody(payload: unknown): string {
  return JSON.stringify(payload, (_k, v) => (typeof v === "bigint" ? Number(v) : v));
}

export function ok<T>(data: T, status = 200) {
  return new NextResponse(jsonBody({ ok: true, data }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export function fail(message: string, status = 400) {
  return NextResponse.json({ ok: false, error: message }, { status });
}

// API 统一错误封装：route handler 用 handle 包裹（兼容 NextResponse 与原生 Response）
export function handle<A extends unknown[]>(
  fn: (...args: A) => Promise<Response>
): (...args: A) => Promise<Response> {
  return async (...args: A) => {
    try {
      return await fn(...args);
    } catch (err) {
      if (err instanceof AppError) return fail(err.message, err.status);
      if (err instanceof ZodError) {
        const msg = err.issues[0]?.message || "参数错误";
        return fail(msg, 422);
      }
      console.error("[api:error]", err);
      return fail("服务器内部错误", 500);
    }
  };
}

/**
 * 反向代理后的对外地址。
 * 容器内的 req.url 可能指向内部绑定地址（如 http://0.0.0.0:3000），直接拿它做重定向
 * 会把用户跳到内网/无效地址。优先用代理传来的 X-Forwarded-*，其次 Host。
 * X-Forwarded-* 由客户端可控（未部署可信代理时），因此主机名与协议都要过白名单式校验：
 * 畸形值（含换行/空格/路径字符的 header 注入尝试）一律忽略并回落到 Host / 请求地址
 */
const HOST_RE = /^(\[[0-9a-fA-F:.]+\]|[a-zA-Z0-9.-]+)(:\d{1,5})?$/;

function safeHost(v: string | undefined): string | undefined {
  return v && HOST_RE.test(v) ? v : undefined;
}

function safeProto(v: string | undefined): "http" | "https" | undefined {
  return v === "http" || v === "https" ? v : undefined;
}

export function publicUrl(req: Request, path = "/"): URL {
  const first = (v: string | null) => v?.split(",")[0]?.trim() || undefined;
  const base = new URL(req.url);
  const host =
    safeHost(first(req.headers.get("x-forwarded-host"))) ??
    safeHost(first(req.headers.get("host"))) ??
    base.host;
  const proto =
    safeProto(first(req.headers.get("x-forwarded-proto"))) ??
    (base.protocol === "https:" ? "https" : "http");
  return new URL(path, `${proto}://${host}`);
}

// 变更类请求的简单 Origin 校验（CSRF 加固，配合 SameSite=Lax Cookie）
export function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return; // 同源 fetch 或非浏览器客户端
  const host = req.headers.get("host");
  try {
    if (new URL(origin).host !== host) {
      throw new AppError("跨站请求被拒绝", 403);
    }
  } catch {
    throw new AppError("跨站请求被拒绝", 403);
  }
}
