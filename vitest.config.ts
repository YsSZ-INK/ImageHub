import { defineConfig } from "vitest/config";
import path from "path";

// 单测只覆盖纯逻辑（权限判定 / 限流 / 缓存键 / 地址解析），不启动 Next、不连数据库
export default defineConfig({
  // 单测不处理样式：跳过项目里的 Tailwind PostCSS 配置（它只能在 Next 构建链里加载）
  css: { postcss: { plugins: [] } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "src") },
  },
});
