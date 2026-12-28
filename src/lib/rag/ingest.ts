import { createHash } from "node:crypto";
import { chunkDocument, type ChunkOptions } from "./chunk";
import { embedTexts } from "./embed";

/**
 * 文档 RAG 写入路径（上传时一次性）：把整篇文本切块 → 批量嵌入 → 落库为 document_chunks。
 * 库写入经注入的 insertChunks 完成（便于测试，也避免本模块耦合 supabase 链式类型）。
 */

export interface ChunkRow {
  document_id: string;
  user_id: string;
  seq: number;
  content: string;
  embedding: number[];
  token_count: number;
  metadata: { heading?: string; headingPath?: string[] };
  content_hash: string;
}

export interface IngestParams {
  userId: string;
  documentId: string;
  text: string;
  /** 写入片段行；返回 { error }（成功时 error 为 null）。由调用方用 supabase 实现。 */
  insertChunks: (
    rows: ChunkRow[],
  ) => Promise<{ error: { message: string } | null }>;
  /**
   * 按 content_hash 批量查该用户已有分块的嵌入（hash → 向量）。
   * 命中的分块直接复用向量、不再调嵌入接口——重传同一文件 / 会话附件与文档库
   * 各存一份等场景零嵌入费用。省略则全量嵌入（行为同引入前）。
   */
  lookupEmbeddings?: (hashes: string[]) => Promise<Map<string, number[]>>;
  /** 仅测试注入；默认用 embedTexts（与检索同一 embedding 模型） */
  embedFn?: (texts: string[]) => Promise<number[][]>;
  chunkOpts?: ChunkOptions;
}

function hashContent(content: string): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 16);
}

export async function ingestDocument(
  params: IngestParams,
): Promise<{ chunkCount: number; reusedCount: number }> {
  const chunks = chunkDocument(params.text, params.chunkOpts);
  if (chunks.length === 0) return { chunkCount: 0, reusedCount: 0 };

  // hash 覆盖实际送嵌入的文本（面包屑 + 内容）：切块结构或标题路径变化时
  // 复用自然失效，旧口径的历史向量不会被错误续用
  const hashes = chunks.map((c) => hashContent(c.embeddingText));
  // 嵌入复用：同 hash（同内容）分块直接取历史向量。查询失败按未命中降级（全量嵌入）。
  let existing = new Map<string, number[]>();
  if (params.lookupEmbeddings) {
    try {
      existing = await params.lookupEmbeddings([...new Set(hashes)]);
    } catch (e) {
      console.error("查询已有分块嵌入失败，降级为全量嵌入", e);
    }
  }

  const missIdx = chunks
    .map((_, i) => i)
    .filter((i) => !existing.has(hashes[i]));
  const embed = params.embedFn ?? embedTexts;
  const vectors =
    missIdx.length > 0
      ? await embed(missIdx.map((i) => chunks[i].embeddingText))
      : [];
  if (vectors.length !== missIdx.length) {
    throw new Error(
      `嵌入数量与分块数不符：chunks ${missIdx.length}，vectors ${vectors.length}`,
    );
  }
  const vectorByIdx = new Map(missIdx.map((idx, j) => [idx, vectors[j]]));

  const rows: ChunkRow[] = chunks.map((c, i) => ({
    document_id: params.documentId,
    user_id: params.userId,
    seq: c.seq,
    content: c.content,
    embedding: existing.get(hashes[i]) ?? vectorByIdx.get(i)!,
    token_count: c.tokenCount,
    metadata: c.metadata,
    content_hash: hashes[i],
  }));

  const { error } = await params.insertChunks(rows);
  if (error) throw new Error(`写入文档片段失败：${error.message}`);

  return { chunkCount: chunks.length, reusedCount: chunks.length - missIdx.length };
}
