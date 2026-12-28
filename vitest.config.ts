import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    // 构建产物里排除 .next：standalone 输出会把 src 整份拷进
    // .next/standalone/src/，其中的 *.test.ts 会被再跑一遍——跑的是上次 build 时
    // 的旧代码副本，用例数随「最近有没有 build 过」漂移，早晚造出假绿/假红。
    // 必须带上 configDefaults.exclude，否则 node_modules/dist 等默认排除会被顶掉。
    exclude: [...configDefaults.exclude, "**/.next/**"],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "src") },
  },
});
