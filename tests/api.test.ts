import { describe, expect, it } from "vitest";
import { AppError, assertSameOrigin, publicUrl } from "@/lib/api";

function req(url: string, headers: Record<string, string> = {}) {
  return new Request(url, { headers });
}

describe("publicUrl：反向代理后的对外地址", () => {
  it("优先采用 X-Forwarded-Host / X-Forwarded-Proto", () => {
    const r = req("http://0.0.0.0:3000/api/x", {
      "x-forwarded-host": "img.example.com",
      "x-forwarded-proto": "https",
    });
    expect(publicUrl(r, "/verify?t=1").toString()).toBe("https://img.example.com/verify?t=1");
  });

  it("多级代理只取第一个值", () => {
    const r = req("http://0.0.0.0:3000/", {
      "x-forwarded-host": "img.example.com, inner.local",
      "x-forwarded-proto": "https, http",
    });
    expect(publicUrl(r).origin).toBe("https://img.example.com");
  });

  it("畸形转发主机名被忽略，回落到 Host（防 header 注入把链接指向外部域）", () => {
    for (const bad of ["evil.com/../x", "evil.com x", "//evil.com"]) {
      const r = req("http://0.0.0.0:3000/", {
        "x-forwarded-host": bad,
        host: "localhost:3000",
      });
      expect(publicUrl(r).origin).toBe("http://localhost:3000");
    }
  });

  it("转发协议只接受 http/https", () => {
    const r = req("https://img.example.com/", { "x-forwarded-proto": "javascript" });
    expect(publicUrl(r).protocol).toBe("https:");
    const r2 = req("http://img.example.com/", { "x-forwarded-proto": "file" });
    expect(publicUrl(r2).protocol).toBe("http:");
  });
});

describe("assertSameOrigin：变更类请求的 Origin 校验", () => {
  it("同源放行", () => {
    expect(() => assertSameOrigin(req("http://localhost:3000/api/x", { origin: "http://localhost:3000", host: "localhost:3000" }))).not.toThrow();
  });

  it("跨站拒绝", () => {
    try {
      assertSameOrigin(req("http://localhost:3000/api/x", { origin: "http://evil.com", host: "localhost:3000" }));
      throw new Error("应当抛出 AppError");
    } catch (e) {
      expect(e).toBeInstanceOf(AppError);
      expect((e as AppError).status).toBe(403);
    }
  });

  it("没有 Origin（同源 fetch / 非浏览器客户端）放行", () => {
    expect(() => assertSameOrigin(req("http://localhost:3000/api/x", { host: "localhost:3000" }))).not.toThrow();
  });
});
