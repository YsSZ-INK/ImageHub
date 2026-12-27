import { beforeEach, describe, expect, it, vi } from "vitest";

// 限流单测只验证进程内存分支：把 Redis 取客户端固定为 null（等价于未配置 Redis）
vi.mock("@/lib/redis", () => ({ getRedis: async () => null }));

const { rateLimit } = await import("@/lib/rate-limit");

describe("限流（内存分支）", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it("窗口内超过上限后拒绝，并给出剩余秒数", async () => {
    const key = `t-${Math.random()}`;
    const first = await rateLimit(key, 2, 60_000);
    const second = await rateLimit(key, 2, 60_000);
    const third = await rateLimit(key, 2, 60_000);
    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
    expect(third.success).toBe(false);
    expect(third.retryAfter).toBeGreaterThan(0);
  });

  it("不同 key 互不影响", async () => {
    const a = await rateLimit(`a-${Math.random()}`, 1, 60_000);
    const b = await rateLimit(`b-${Math.random()}`, 1, 60_000);
    expect(a.success).toBe(true);
    expect(b.success).toBe(true);
  });

  it("窗口过期后重新计数", async () => {
    const key = `w-${Math.random()}`;
    vi.useFakeTimers();
    expect((await rateLimit(key, 1, 1000)).success).toBe(true);
    expect((await rateLimit(key, 1, 1000)).success).toBe(false);
    vi.advanceTimersByTime(1500);
    expect((await rateLimit(key, 1, 1000)).success).toBe(true);
    vi.useRealTimers();
  });
});
