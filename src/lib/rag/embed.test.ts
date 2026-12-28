import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { embedTexts, embedQuery, isEmbeddingEnabled } from "./embed";
import type { EmbedClient } from "./embed";

/** 桩 client：按请求条数返回等长的 dim 维向量，记录调用次数与批大小。 */
function stubClient(dim = 1024) {
  const calls: string[][] = [];
  const client: EmbedClient = {
    embeddings: {
      create: async ({ input }) => {
        calls.push(input);
        return { data: input.map(() => ({ embedding: Array(dim).fill(0.1) })) };
      },
    },
  };
  return { client, calls };
}

describe("embed", () => {
  beforeEach(() => {
    vi.stubEnv("EMBEDDING_API_KEY", "k");
    vi.stubEnv("EMBEDDING_DIM", "1024");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("isEmbeddingEnabled 跟随 EMBEDDING_API_KEY", () => {
    expect(isEmbeddingEnabled()).toBe(true);
    vi.stubEnv("EMBEDDING_API_KEY", "");
    expect(isEmbeddingEnabled()).toBe(false);
  });

  it("按 batchSize 分批，向量按输入顺序返回", async () => {
    const { client, calls } = stubClient();
    const texts = ["a", "b", "c", "d", "e"];
    const vecs = await embedTexts(texts, { client, batchSize: 2 });
    expect(vecs).toHaveLength(5);
    expect(vecs[0]).toHaveLength(1024);
    // 5 条按每批 2 → 3 批
    expect(calls.map((c) => c.length)).toEqual([2, 2, 1]);
  });

  it("空输入直接返回空数组，不调用 client", async () => {
    const { client, calls } = stubClient();
    const vecs = await embedTexts([], { client });
    expect(vecs).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it("维度与 EMBEDDING_DIM 不符时抛错", async () => {
    const { client } = stubClient(512); // 返回 512 维，但 env 要求 1024
    await expect(embedTexts(["x"], { client })).rejects.toThrow(/维度/);
  });

  it("embedQuery 返回单条向量", async () => {
    const { client } = stubClient();
    const v = await embedQuery("问题", { client });
    expect(v).toHaveLength(1024);
  });

  it("未配置 EMBEDDING_API_KEY 时抛错", async () => {
    vi.stubEnv("EMBEDDING_API_KEY", "");
    const { client } = stubClient();
    await expect(embedTexts(["x"], { client })).rejects.toThrow(/EMBEDDING_API_KEY/);
  });
});
