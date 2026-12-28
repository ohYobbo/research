import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { chunkDocument, estimateTokens, type Chunk } from "@/lib/rag/chunk";
import { extractSection } from "@/lib/documents/fulltext";

/**
 * RAG 评测 harness：在内存里复刻线上检索语义（chunkDocument → 嵌入 →
 * 余弦 top-k + 阈值，与 retrieve.ts / pgvector RPC 同口径——DB 侧只是余弦
 * 排序的忠实实现，被优化的切块/嵌入内容/rerank 全在 DB 上游），不写真实库。
 * 嵌入函数注入（沿用仓库 insertChunks/embedFn 的 DI seam 风格），
 * 离线单测用假嵌入器，跑分入口接真实 bge-m3。
 */

export type QueryType =
  | "direct"
  | "heading"
  | "paraphrase"
  | "table"
  | "confusable"
  | "section";

export interface EvalQuery {
  id: string;
  type: QueryType;
  query: string;
  /** 期望命中的文档 id（= corpus 文件名去扩展名） */
  doc: string;
  /** 判中子串：任一出现在命中块内容中即算 snippet 命中（去空白后包含） */
  snippets: string[];
  note?: string;
}

export interface CorpusDoc {
  docId: string;
  text: string;
}

export interface IndexedChunk {
  docId: string;
  chunk: Chunk;
  embedding: number[];
}

export interface EmbedFns {
  embedTexts(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

export interface RetrieveOptions {
  /** 与 retrieve.ts 的 defaultTopK 同默认 */
  topK?: number;
  /** 与 retrieve.ts 的 defaultMinSimilarity 同默认 */
  minSimilarity?: number;
  /**
   * 父节回填开关（与线上 expandChunksToSections 同语义）：命中块替换为所在节
   * 子树、同节多命中合并占首位。衡量的是「喂给模型的上下文是否含答案」。
   */
  sectionExpand?: boolean | { maxSectionTokens?: number };
}

export interface QueryResult {
  id: string;
  type: QueryType;
  query: string;
  expectedDoc: string;
  /** top-k 内有块属于期望文档 */
  docHit: boolean;
  /** top-k 内有期望文档的块且含判中子串 */
  snippetHit: boolean;
  /** 首个 snippet 命中块的名次（1 起）；未命中为 0 */
  snippetRank: number;
  /** 首个 snippet 命中块的倒数排名；未命中为 0 */
  reciprocalRank: number;
  /** top-k 命中块的 docId 序列（诊断用） */
  topDocs: string[];
}

export interface TypeMetrics {
  total: number;
  docRecall: number;
  /** snippet 命中率（top-k 全窗口） */
  snippetRecall: number;
  /** snippet 命中且排名第 1 / 前 3 的比例（top-k 饱和时靠名次分辨优劣） */
  recallAt1: number;
  recallAt3: number;
  mrr: number;
}

export interface EvalReport {
  total: number;
  docRecall: number;
  snippetRecall: number;
  recallAt1: number;
  recallAt3: number;
  mrr: number;
  byType: Record<string, TypeMetrics>;
  queries: QueryResult[];
}

/** 读取语料目录（.md/.txt），文件名去扩展名即 docId；按文件名排序保证确定性。 */
export function loadCorpus(dir: string): CorpusDoc[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md") || f.endsWith(".txt"))
    .sort()
    .map((f) => ({
      docId: f.replace(/\.(md|txt)$/, ""),
      text: readFileSync(path.join(dir, f), "utf8"),
    }));
}

/** 读取查询集 JSON（{ queries: EvalQuery[] }），做最小结构校验。 */
export function loadQueries(file: string): EvalQuery[] {
  const raw = JSON.parse(readFileSync(file, "utf8")) as {
    queries?: EvalQuery[];
  };
  const queries = raw.queries;
  if (!Array.isArray(queries) || queries.length === 0) {
    throw new Error(`查询集为空或缺少 queries 字段：${file}`);
  }
  for (const q of queries) {
    if (!q.id || !q.query || !q.doc || !Array.isArray(q.snippets)) {
      throw new Error(`查询结构不完整：${JSON.stringify(q)}`);
    }
  }
  return queries;
}

const stripWs = (s: string) => s.replace(/\s+/g, "");

/**
 * 判中：任一 snippet 去空白后是 content 去空白的子串。
 * 去空白是为中和 chunker 句间补空格等产物差异；snippet 不得跨句，
 * 否则可能被块边界切开而误判 miss。
 */
export function snippetMatches(content: string, snippets: string[]): boolean {
  const c = stripWs(content);
  return snippets.some((s) => c.includes(stripWs(s)));
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

/** 全量语料切块 + 嵌入，建内存索引。 */
export async function buildIndex(
  docs: CorpusDoc[],
  embedTexts: EmbedFns["embedTexts"],
): Promise<IndexedChunk[]> {
  const entries = docs.flatMap((d) =>
    chunkDocument(d.text).map((chunk) => ({ docId: d.docId, chunk })),
  );
  // 与线上 ingest 同口径：送嵌入的是 embeddingText（面包屑 + 内容）
  const vectors = await embedTexts(entries.map((e) => e.chunk.embeddingText));
  if (vectors.length !== entries.length) {
    throw new Error(
      `嵌入数量与分块数不符：chunks ${entries.length}，vectors ${vectors.length}`,
    );
  }
  return entries.map((e, i) => ({ ...e, embedding: vectors[i] }));
}

export interface RetrievedHit {
  docId: string;
  content: string;
  similarity: number;
  headingPath?: string[];
}

/** 余弦 top-k + 阈值过滤，与线上 match_document_chunks 同口径。 */
export function retrieveTopK(
  index: IndexedChunk[],
  queryEmbedding: number[],
  opts: RetrieveOptions = {},
): RetrievedHit[] {
  const topK = opts.topK ?? 6;
  const minSimilarity = opts.minSimilarity ?? 0.3;
  return index
    .map((c) => ({
      docId: c.docId,
      content: c.chunk.content,
      similarity: cosine(c.embedding, queryEmbedding),
      headingPath: c.chunk.metadata.headingPath,
    }))
    .filter((h) => h.similarity >= minSimilarity)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, topK);
}

/** 父节回填（内存版，与线上 expandChunksToSections 同语义）：节替换 + 同节合并。 */
export function expandHitsToSections(
  hits: RetrievedHit[],
  docsById: Map<string, CorpusDoc>,
  maxSectionTokens: number,
): RetrievedHit[] {
  const out: RetrievedHit[] = [];
  const seen = new Map<string, RetrievedHit>();
  for (const h of hits) {
    const doc = docsById.get(h.docId);
    if (!h.headingPath?.length || !doc) {
      out.push(h);
      continue;
    }
    const section = extractSection(doc.text, h.headingPath);
    if (!section || estimateTokens(section) > maxSectionTokens) {
      out.push(h);
      continue;
    }
    const key = `${h.docId}\n${h.headingPath.join("\n")}`;
    const existing = seen.get(key);
    if (existing) {
      existing.similarity = Math.max(existing.similarity, h.similarity);
      continue;
    }
    const merged: RetrievedHit = { ...h, content: section };
    seen.set(key, merged);
    out.push(merged);
  }
  return out;
}

function aggregate(results: QueryResult[]): TypeMetrics {
  const total = results.length;
  if (total === 0) {
    return { total: 0, docRecall: 0, snippetRecall: 0, recallAt1: 0, recallAt3: 0, mrr: 0 };
  }
  const sum = (f: (r: QueryResult) => number) =>
    results.reduce((n, r) => n + f(r), 0);
  return {
    total,
    docRecall: sum((r) => (r.docHit ? 1 : 0)) / total,
    snippetRecall: sum((r) => (r.snippetHit ? 1 : 0)) / total,
    recallAt1: sum((r) => (r.snippetRank === 1 ? 1 : 0)) / total,
    recallAt3: sum((r) => (r.snippetRank >= 1 && r.snippetRank <= 3 ? 1 : 0)) / total,
    mrr: sum((r) => r.reciprocalRank) / total,
  };
}

export async function evaluate(
  docs: CorpusDoc[],
  queries: EvalQuery[],
  embed: EmbedFns,
  opts: RetrieveOptions = {},
): Promise<EvalReport> {
  const index = await buildIndex(docs, embed.embedTexts);
  const docsById = new Map(docs.map((d) => [d.docId, d]));
  const sectionOpts =
    opts.sectionExpand === true
      ? {}
      : opts.sectionExpand === false || opts.sectionExpand === undefined
        ? null
        : opts.sectionExpand;
  const results: QueryResult[] = [];

  for (const q of queries) {
    let hits = retrieveTopK(index, await embed.embedQuery(q.query), opts);
    if (sectionOpts) {
      hits = expandHitsToSections(
        hits,
        docsById,
        sectionOpts.maxSectionTokens ?? 2000,
      );
    }
    let snippetRank = 0;
    hits.forEach((h, i) => {
      if (
        snippetRank === 0 &&
        h.docId === q.doc &&
        snippetMatches(h.content, q.snippets)
      ) {
        snippetRank = i + 1;
      }
    });
    results.push({
      id: q.id,
      type: q.type,
      query: q.query,
      expectedDoc: q.doc,
      docHit: hits.some((h) => h.docId === q.doc),
      snippetHit: snippetRank > 0,
      snippetRank,
      reciprocalRank: snippetRank > 0 ? 1 / snippetRank : 0,
      topDocs: hits.map((h) => h.docId),
    });
  }

  const byType: Record<string, TypeMetrics> = {};
  for (const r of results) {
    (byType[r.type] ??= {
      total: 0,
      docRecall: 0,
      snippetRecall: 0,
      recallAt1: 0,
      recallAt3: 0,
      mrr: 0,
    });
  }
  for (const type of Object.keys(byType)) {
    byType[type] = aggregate(results.filter((r) => r.type === type));
  }

  const overall = aggregate(results);
  return { ...overall, byType, queries: results };
}
