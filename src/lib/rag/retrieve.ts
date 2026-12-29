import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { embedQuery } from "./embed";

/**
 * 文档 RAG 读取路径：把用户问题嵌成向量，调用 Firestore 原生向量检索 `findNearest`
 * 取回最相关的若干片段（库内完成 user 过滤 + 余弦距离排序 + top-k + 阈值）。
 *
 * 检索范围 = 全局库（isGlobal == true）∪ 本会话附件（documentId in docIds）。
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

export interface RetrieveParams {
  db: Firestore;
  userId: string;
  query: string;
  topK?: number;
  minSimilarity?: number;
  /**
   * 本会话附件的 document id 列表。检索范围 = 全局库（isGlobal == true）∪ 这些附件。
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

const FIRESTORE_IN_LIMIT = 30;

function docToChunk(
  id: string,
  data: Record<string, unknown>,
): RetrievedChunk | null {
  const rawDistance = data.vector_distance;
  const distance = typeof rawDistance === "number" ? rawDistance : 1;
  const similarity = 1 - distance;
  const documentId = typeof data.documentId === "string" ? data.documentId : "";
  const content = typeof data.content === "string" ? data.content : "";
  if (!documentId || !content) return null;

  const meta =
    data.metadata && typeof data.metadata === "object"
      ? (data.metadata as { heading?: string; headingPath?: string[] })
      : {};

  return {
    id,
    documentId,
    documentTitle:
      typeof data.documentTitle === "string" ? data.documentTitle : "",
    seq: typeof data.seq === "number" ? data.seq : 0,
    content,
    metadata: meta,
    similarity,
  };
}

export async function retrieveChunks(
  params: RetrieveParams,
): Promise<RetrievedChunk[]> {
  const query = params.query.trim();
  if (!query) return [];

  const topK = params.topK ?? defaultTopK();
  const minSimilarity = params.minSimilarity ?? defaultMinSimilarity();
  const distanceThreshold = Math.max(0, Math.min(2, 1 - minSimilarity));

  const embed = params.embedFn ?? embedQuery;
  const queryEmbedding = await embed(query);
  const queryVector = FieldValue.vector(queryEmbedding);

  const chunksCol = params.db.collection("document_chunks");
  const queries = [
    chunksCol
      .where("userId", "==", params.userId)
      .where("isGlobal", "==", true)
      .findNearest({
        vectorField: "embedding",
        queryVector,
        limit: topK,
        distanceMeasure: "COSINE",
        distanceResultField: "vector_distance",
        distanceThreshold,
      })
      .get(),
  ];

  const uniqueDocIds = [...new Set(params.docIds ?? [])];
  for (let i = 0; i < uniqueDocIds.length; i += FIRESTORE_IN_LIMIT) {
    const batch = uniqueDocIds.slice(i, i + FIRESTORE_IN_LIMIT);
    queries.push(
      chunksCol
        .where("userId", "==", params.userId)
        .where("documentId", "in", batch)
        .findNearest({
          vectorField: "embedding",
          queryVector,
          limit: topK,
          distanceMeasure: "COSINE",
          distanceResultField: "vector_distance",
          distanceThreshold,
        })
        .get(),
    );
  }

  let snapshots;
  try {
    snapshots = await Promise.all(queries);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`文档检索失败：${msg}`);
  }

  const byId = new Map<string, RetrievedChunk>();
  for (const snap of snapshots) {
    for (const doc of snap.docs) {
      if (byId.has(doc.id)) continue;
      const chunk = docToChunk(doc.id, doc.data() as Record<string, unknown>);
      if (chunk && chunk.similarity >= minSimilarity) {
        byId.set(doc.id, chunk);
      }
    }
  }

  return [...byId.values()]
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, topK);
}
