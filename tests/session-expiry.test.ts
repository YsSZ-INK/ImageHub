import { describe, expect, it } from "vitest";
import { authConfig, SESSION_ABSOLUTE_MS } from "@/lib/auth.config";

// jwt 回调的入参/出参类型由 NextAuth 生成，测试里只关心行为，统一放宽为 unknown
type JwtCallback = (args: Record<string, unknown>) => unknown;
const jwt = authConfig.callbacks.jwt as unknown as JwtCallback;

describe("会话绝对有效期（1 天）", () => {
  it("登录时写入登录时刻 lt，并在有效期内保留会话", () => {
    const token: Record<string, unknown> = {};
    jwt({ token, user: { id: "u1", role: "USER", tokenVersion: 0 } });
    expect(typeof token.lt).toBe("number");

    const kept = jwt({ token }) as Record<string, unknown>;
    expect(kept).toBe(token);
    expect(kept.id).toBe("u1");
  });

  it("登录满 24 小时后返回 null，作废旧会话（不因访问续期）", () => {
    const token: Record<string, unknown> = {
      id: "u1",
      lt: Date.now() - SESSION_ABSOLUTE_MS - 1000,
    };
    expect(jwt({ token })).toBeNull();
  });

  it("旧令牌缺少 lt 时从本次访问开始计时，不会被集体踢下线", () => {
    const token: Record<string, unknown> = { id: "u2", role: "USER" };
    const kept = jwt({ token }) as Record<string, unknown>;
    expect(typeof kept.lt).toBe("number");
    expect(kept.id).toBe("u2");
  });

  it("会话 maxAge 与绝对有效期一致（JWT exp 同为 1 天）", () => {
    expect(authConfig.session.maxAge).toBe(24 * 60 * 60);
  });
});
