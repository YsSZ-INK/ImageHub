import type { NextConfig } from "next";

// 内容安全策略：Next 会注入内联 bootstrap 脚本与内联样式，故 script/style 需 'unsafe-inline'；
// 开发模式 HMR 走 eval 与 WebSocket，额外放行（生产不放开，避免 eval 被利用）
const isDev = process.env.NODE_ENV !== "production";
const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  // 图片/视频：站内 API 直出，另有 blob:（本地上传预览）与 data:（占位图）；
  // 头像等外部链接允许 https:
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // 独立输出，便于 Docker 部署
  output: "standalone",
  // 图片一律通过受保护 API 路由访问，使用原生 <img> 懒加载
  images: { unoptimized: true },
  // 经过 middleware 的请求体上限（默认 10MB 会截断大图上传，上传路由另在 matcher 中排除）
  experimental: { middlewareClientMaxBodySize: "64mb" },
  // 备份打包库保持外部 require（standalone 输出自动追踪依赖）
  serverExternalPackages: ["tar"],
  async headers() {
    // 水墨背景图：构建期资源、内容不变，长缓存（原图 1.5~2MB，重复协商 304 是无谓开销）
    const inkImmutable = [
      ...[1, 2, 3, 4].map((n) => ({
        source: `/ink-${n}.webp`,
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      })),
    ];
    return [
      ...inkImmutable,
      {
        // 全站基础安全响应头。
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Content-Security-Policy", value: CSP },
        ],
      },
    ];
  },
};

export default nextConfig;
