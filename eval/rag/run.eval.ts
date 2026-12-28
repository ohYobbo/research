import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvConfig } from "@next/env";
import { evaluate, loadCorpus, loadQueries, type EmbedFns } from "./harness";

/**
 * RAG 评测跑分入口（真实嵌入，联网）。不在 `npm test` 的 include 内，
 * 由独立配置 vitest.eval.config.ts 驱动：
 *
 *   RAG_EVAL_LABEL=baseline npm run eval:rag
 *
 * - 读 .env.local 的 EMBEDDING_API_KEY（缺失直接报错，不静默跳过）；
 * - 嵌入按「模型 + 文本」hash 落盘缓存（.cache/，gitignore），重复跑零 API 费用；
 * - RAG_EVAL_LABEL 存在时把分数写入 results/<label>.json 入库存档，跨 Phase 对比。
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CACHE_FILE = path.join(HERE, ".cache", "embeddings.json");
const RESULTS_DIR = path.join(HERE, "results");

// vitest 会把 NODE_ENV 设为 test，而 @next/env 在 test 模式下按 dotenv 约定
// 不加载 .env.local（本地 key 恰在其中），故临时切 development 加载后还原。
{
  const env = process.env as Record<string, string | undefined>;
  const prev = env.NODE_ENV;
  env.NODE_ENV = "development";
  loadEnvConfig(process.cwd());
  env.NODE_ENV = prev;
}

/** 包一层内容寻址缓存；misses 走真实 embedTexts（bge-m3）。 */
function makeCachedEmbed(): EmbedFns {
  const model = process.env.EMBEDDING_MODEL || "BAAI/bge-m3";
  let cache: Record<string, number[]> = {};
  try {
    cache = JSON.parse(readFileSync(CACHE_FILE, "utf8"));
  } catch {
    // 无缓存文件按空缓存起步
  }
  const keyOf = (text: string) =>
    createHash("sha256").update(`${model}\u0000${text}`).digest("hex");

  const embedTexts = async (texts: string[]): Promise<number[][]> => {
    const misses = texts
      .map((text, i) => ({ text, i, key: keyOf(text) }))
      .filter((m) => !cache[m.key]);
    if (misses.length > 0) {
      const { embedTexts: realEmbed } = await import("@/lib/rag/embed");
      const vectors = await realEmbed(misses.map((m) => m.text));
      misses.forEach((m, j) => {
        cache[m.key] = vectors[j];
      });
      mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
      writeFileSync(CACHE_FILE, JSON.stringify(cache));
    }
    return texts.map((t) => cache[keyOf(t)]);
  };

  return { embedTexts, embedQuery: async (t) => (await embedTexts([t]))[0] };
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

describe("RAG 基线评测", () => {
  it("跑分并落档", async () => {
    expect(
      process.env.EMBEDDING_API_KEY,
      "未配置 EMBEDDING_API_KEY（.env.local），无法跑真实嵌入评测",
    ).toBeTruthy();

    const docs = loadCorpus(path.join(HERE, "corpus"));
    const queries = loadQueries(path.join(HERE, "queries.json"));
    // 与 retrieve.ts 的 env 口径一致
    const topK = Number(process.env.RAG_TOP_K) > 0 ? Number(process.env.RAG_TOP_K) : 6;
    const minSimilarity =
      Number(process.env.RAG_MIN_SIMILARITY) >= 0 ? Number(process.env.RAG_MIN_SIMILARITY) : 0.3;

    const embed = makeCachedEmbed();
    const report = await evaluate(docs, queries, embed, {
      topK,
      minSimilarity,
    });
    // 第二遍：开父节回填（嵌入全缓存命中，零 API 费用），衡量喂给模型的上下文质量
    const expanded = await evaluate(docs, queries, embed, {
      topK,
      minSimilarity,
      sectionExpand: true,
    });

    const lines: string[] = [];
    lines.push(`语料 ${docs.length} 篇 | 查询 ${report.total} 条 | top-${topK} | 阈值 ${minSimilarity}`);
    lines.push(
      `总体：doc ${pct(report.docRecall)} | snippet@${topK} ${pct(report.snippetRecall)} | @1 ${pct(report.recallAt1)} | @3 ${pct(report.recallAt3)} | MRR ${report.mrr.toFixed(3)}`,
    );
    for (const [type, m] of Object.entries(report.byType)) {
      lines.push(
        `  ${type.padEnd(10)} n=${m.total} | doc ${pct(m.docRecall)} | snippet ${pct(m.snippetRecall)} | @1 ${pct(m.recallAt1)} | @3 ${pct(m.recallAt3)} | MRR ${m.mrr.toFixed(3)}`,
      );
    }
    lines.push(
      `父节回填后：snippet@${topK} ${pct(expanded.snippetRecall)} | @1 ${pct(expanded.recallAt1)} | @3 ${pct(expanded.recallAt3)} | MRR ${expanded.mrr.toFixed(3)}`,
    );
    const misses = report.queries.filter((q) => !q.snippetHit);
    if (misses.length > 0) {
      lines.push(`未命中 ${misses.length} 条：`);
      for (const q of misses) {
        lines.push(`  [${q.id}][${q.type}] ${q.query} → 期望 ${q.expectedDoc}，检回 [${q.topDocs.join(", ") || "无"}]`);
      }
    }
    console.log(`\n${lines.join("\n")}\n`);

    const label = process.env.RAG_EVAL_LABEL;
    if (label) {
      mkdirSync(RESULTS_DIR, { recursive: true });
      const file = path.join(RESULTS_DIR, `${label}.json`);
      writeFileSync(
        file,
        `${JSON.stringify(
          {
            label,
            generatedAt: new Date().toISOString(),
            config: {
              model: process.env.EMBEDDING_MODEL || "BAAI/bge-m3",
              topK,
              minSimilarity,
            },
            metrics: {
              docRecall: report.docRecall,
              snippetRecall: report.snippetRecall,
              recallAt1: report.recallAt1,
              recallAt3: report.recallAt3,
              mrr: report.mrr,
            },
            byType: report.byType,
            sectionExpanded: {
              metrics: {
                docRecall: expanded.docRecall,
                snippetRecall: expanded.snippetRecall,
                recallAt1: expanded.recallAt1,
                recallAt3: expanded.recallAt3,
                mrr: expanded.mrr,
              },
              byType: expanded.byType,
            },
            queries: report.queries,
          },
          null,
          2,
        )}\n`,
      );
      console.log(`分数已写入 ${path.relative(process.cwd(), file)}`);
    }

    expect(report.total).toBe(queries.length);
  });
});
