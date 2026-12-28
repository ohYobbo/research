import { defineConfig } from "vitest/config";
import path from "node:path";

/**
 * RAG 评测专用配置（npm run eval:rag）。与常规 vitest.config.ts 分开：
 * 跑分要联真实嵌入 API，绝不能混进 `npm test`；离线的 harness.test.ts
 * 则走常规配置随全量测试跑。
 */
export default defineConfig({
  test: {
    environment: "node",
    include: ["eval/rag/run.eval.ts"],
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "src") },
  },
});
