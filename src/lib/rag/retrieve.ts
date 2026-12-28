import { embedQuery } from "./embed";

/**
 * 文档 RAG 读取路径：把用户问题嵌成向量，调 pgvector RPC `match_document_chunks`
 * 取回最相关的若干片段（库内完成 user 过滤 + 余弦排序 + top-k + 阈值）。
 * 嵌入用与写入相同的模型，向量才在同一空间可比。
 */

export interface RetrievedChunk {
  id: string;
  documentId: string;
  documentTitle: string;
  seq: number;
  content: string;
  metadata: { heading?: string; headingPath?: string[] };
  similarity: number;
}

/** supabase client 的最小子集（仅 rpc），便于测试注入。 */
interface RpcClient {
  rpc(
    fn: string,
    args: Record<string, unknown>,
  ): Promise<{ data: unknown; error: { message: string } | null }>;
}

export interface RetrieveParams {
  supabase: RpcClient;
  userId: string;
  query: string;
  topK?: number;
  minSimilarity?: number;
  /**
   * 本会话附件的 document id 列表。检索范围 = 全局库（conversation_id 为空）∪ 这些附件。
   * 省略/空数组时仅检索全局库。
   */
  docIds?: string[];
  /** 仅测试注入；默认用 embedQuery（与写入同一 embedding 模型） */
  embedFn?: (text: string) => Promise<number[]>;
}

function defaultTopK(): number {
  const n = Number(process.env.RAG_TOP_K);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 6;
}

function defaultMinSimilarity(): number {
  const n = Number(process.env.RAG_MIN_SIMILARITY);
  return Number.isFinite(n) && n >= 0 ? n : 0.3;
}

interface MatchRow {
  id: string;
  document_id: string;
  document_title: string;
  seq: number;
  content: string;
  metadata: { heading?: string; headingPath?: string[] } | null;
  similarity: number;
}

export async function retrieveChunks(
  params: RetrieveParams,
): Promise<RetrievedChunk[]> {
  const query = params.query.trim();
  if (!query) return [];

  const embed = params.embedFn ?? embedQuery;
  const queryEmbedding = await embed(query);

  const { data, error } = await params.supabase.rpc("match_document_chunks", {
    query_embedding: queryEmbedding,
    match_user_id: params.userId,
    match_count: params.topK ?? defaultTopK(),
    min_similarity: params.minSimilarity ?? defaultMinSimilarity(),
    match_doc_ids: params.docIds ?? [],
  });
  if (error) throw new Error(`文档检索失败：${error.message}`);

  const rows = (data ?? []) as MatchRow[];
  return rows.map((r) => ({
    id: r.id,
    documentId: r.document_id,
    documentTitle: r.document_title,
    seq: r.seq,
    content: r.content,
    metadata: r.metadata ?? {},
    similarity: r.similarity,
  }));
}
