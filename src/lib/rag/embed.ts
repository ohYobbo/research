import OpenAI from "openai";

/**
 * 文本嵌入：走 OpenAI 兼容的 /embeddings 端点（默认硅基流动 BAAI/bge-m3，1024 维）。
 * DeepSeek 无嵌入能力，故单独接一个 embedding 供应商；问题与 chunk 必须用同一模型
 * 嵌到同一向量空间，距离才有意义。换 1024 维的其它供应商无需改库，只需重嵌。
 *
 * 读取 env：
 * - EMBEDDING_API_KEY（必填，无则抛错）
 * - EMBEDDING_BASE_URL（默认 https://api.siliconflow.cn/v1）
 * - EMBEDDING_MODEL（默认 BAAI/bge-m3）
 * - EMBEDDING_DIM（默认 1024，须与 vector(N) 一致）
 */

/** 注入式 client：仅取 embeddings.create 子集，便于测试桩。 */
export interface EmbedClient {
  embeddings: {
    create(args: { model: string; input: string[] }): Promise<{
      data: Array<{ embedding: number[] }>;
    }>;
  };
}

export interface EmbedOptions {
  /** 仅测试注入；默认按 env 新建 OpenAI 兼容 client */
  client?: EmbedClient;
  /** 单批最大条数，默认 32 */
  batchSize?: number;
}

interface EmbedConfig {
  apiKey: string;
  baseURL: string;
  model: string;
  dim: number;
}

/** 是否启用 RAG 嵌入（有 key 即启用）。 */
export function isEmbeddingEnabled(): boolean {
  return !!process.env.EMBEDDING_API_KEY;
}

function getEmbedConfig(): EmbedConfig {
  const apiKey = process.env.EMBEDDING_API_KEY;
  if (!apiKey) throw new Error("未配置 EMBEDDING_API_KEY");
  return {
    apiKey,
    baseURL: process.env.EMBEDDING_BASE_URL || "https://api.siliconflow.cn/v1",
    model: process.env.EMBEDDING_MODEL || "BAAI/bge-m3",
    dim: Number(process.env.EMBEDDING_DIM) || 1024,
  };
}

/** 批量嵌入多段文本，返回与输入等长、同序的向量数组。 */
export async function embedTexts(
  texts: string[],
  options: EmbedOptions = {},
): Promise<number[][]> {
  if (texts.length === 0) return [];
  const cfg = getEmbedConfig();
  const client =
    options.client ??
    (new OpenAI({
      apiKey: cfg.apiKey,
      baseURL: cfg.baseURL,
    }) as unknown as EmbedClient);
  const batchSize = options.batchSize ?? 32;

  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const res = await client.embeddings.create({ model: cfg.model, input: batch });
    for (const d of res.data) {
      if (d.embedding.length !== cfg.dim) {
        throw new Error(
          `嵌入维度不符：期望 ${cfg.dim}，实际 ${d.embedding.length}（检查 EMBEDDING_MODEL/EMBEDDING_DIM）`,
        );
      }
      out.push(d.embedding);
    }
  }
  return out;
}

/** 嵌入单条查询文本（提问时用），返回一个向量。 */
export async function embedQuery(
  text: string,
  options: EmbedOptions = {},
): Promise<number[]> {
  const [vec] = await embedTexts([text], options);
  return vec;
}
