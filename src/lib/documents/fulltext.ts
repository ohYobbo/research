import type { Firestore } from "firebase-admin/firestore";
import type { RetrievedChunk } from "@/lib/rag/retrieve";
import { estimateTokens } from "@/lib/rag/chunk";
import { downloadObjectText } from "@/lib/storage/gcs";
import { extractMdPath } from "./storage";

export interface FulltextDoc {
  docId: string;
  title: string;
  markdown: string;
  /** 该篇因累计预算超限被截断到前段（仅末篇可能为 true） */
  clipped: boolean;
}

export interface FulltextResult {
  docs: FulltextDoc[];
  /** 因累计预算超限、完全未纳入的文档标题——供上层点名告知，杜绝静默丢失 */
  omittedTitles: string[];
  /** 便捷标志：存在末篇截断或整篇省略即为 true */
  truncated: boolean;
}

export type ExtractMdDownloader = (
  userId: string,
  docId: string,
) => Promise<string | null>;

const DEFAULT_FULLTEXT_MAX_TOKENS = 6000;
const DEFAULT_FULLTEXT_MAX_TOTAL_TOKENS = 12000;
const MIN_CLIP_TOKENS = 100;
const DEFAULT_SECTION_MAX_TOKENS = 2000;

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
function maxTotalTokens(): number {
  return envInt("RAG_FULLTEXT_MAX_TOTAL_TOKENS", DEFAULT_FULLTEXT_MAX_TOTAL_TOKENS);
}
function fulltextMaxTokens(): number {
  return envInt("RAG_FULLTEXT_MAX_TOKENS", DEFAULT_FULLTEXT_MAX_TOKENS);
}
function sectionMaxTokens(): number {
  return envInt("RAG_SECTION_MAX_TOKENS", DEFAULT_SECTION_MAX_TOKENS);
}

const defaultDownload: ExtractMdDownloader = (userId, docId) =>
  downloadObjectText(extractMdPath(userId, docId));

/**
 * 下载派生 md（失败一律降级为空串，绝不抛出）。cache 供同一次检索的多个回填
 * 阶段（小文档整篇 + 大文档父节）共享，一个文档只下载一次。
 */
async function downloadExtractMd(
  userId: string,
  docId: string,
  cache?: Map<string, string>,
  downloadFn: ExtractMdDownloader = defaultDownload,
): Promise<string> {
  const cached = cache?.get(docId);
  if (cached !== undefined) return cached;
  let md = "";
  try {
    const raw = await downloadFn(userId, docId);
    if (raw) md = raw.trim();
  } catch {
    md = "";
  }
  cache?.set(docId, md);
  return md;
}

function clipToTokens(text: string, approxTokens: number): string {
  return text.slice(0, approxTokens);
}

interface DocRow {
  id: string;
  title: string;
  chunkCount: number;
}

/**
 * 全文投喂：从会话附件中挑「已 ready 且未入 RAG（chunkCount=0）」的文档，读其派生
 * markdown 全文。已入 RAG 的大文档（chunkCount>0）走 knowledge_search，不在此列。
 */
export async function loadFulltextAttachments(
  db: Firestore,
  userId: string,
  docIds: string[],
  opts: { maxTotalTokens?: number; downloadFn?: ExtractMdDownloader } = {},
): Promise<FulltextResult> {
  if (docIds.length === 0) return { docs: [], omittedTitles: [], truncated: false };
  const maxTotal = opts.maxTotalTokens ?? maxTotalTokens();
  const downloadFn = opts.downloadFn ?? defaultDownload;

  let candidates: DocRow[] = [];
  try {
    const refs = docIds.map((id) => db.collection("documents").doc(id));
    const snaps = await db.getAll(...refs);
    candidates = snaps
      .filter((s) => {
        if (!s.exists) return false;
        const d = s.data()!;
        return (
          d.userId === userId &&
          d.status === "ready" &&
          Number(d.chunkCount ?? 0) === 0
        );
      })
      .map((s) => ({
        id: s.id,
        title: String(s.data()!.title ?? ""),
        chunkCount: Number(s.data()!.chunkCount ?? 0),
      }));
  } catch {
    return { docs: [], omittedTitles: [], truncated: false };
  }

  const docs: FulltextDoc[] = [];
  const omittedTitles: string[] = [];
  let total = 0;
  let budgetFull = false;

  for (const d of candidates) {
    if (budgetFull) {
      omittedTitles.push(d.title);
      continue;
    }

    const md = await downloadExtractMd(userId, d.id, undefined, downloadFn);
    if (!md) continue;

    const tokens = estimateTokens(md);
    if (total + tokens <= maxTotal) {
      docs.push({ docId: d.id, title: d.title, markdown: md, clipped: false });
      total += tokens;
      continue;
    }
    const remain = maxTotal - total;
    if (remain >= MIN_CLIP_TOKENS) {
      docs.push({
        docId: d.id,
        title: d.title,
        markdown: clipToTokens(md, remain),
        clipped: true,
      });
    } else {
      omittedTitles.push(d.title);
    }
    budgetFull = true;
  }
  const truncated = omittedTitles.length > 0 || docs.some((d) => d.clipped);
  return { docs, omittedTitles, truncated };
}

/**
 * Small-to-big 检索回填（parent-document retrieval）：把命中块按所属文档分组，对
 * 「整篇 ≤ 阈值」的小文档，用整篇派生 md 合并成单个来源替换其全部命中块。
 */
export async function expandSmallDocsToFulltext(
  userId: string,
  chunks: RetrievedChunk[],
  opts: {
    maxDocTokens?: number;
    mdCache?: Map<string, string>;
    downloadFn?: ExtractMdDownloader;
  } = {},
): Promise<RetrievedChunk[]> {
  if (chunks.length === 0) return chunks;
  const maxDocTokens = opts.maxDocTokens ?? fulltextMaxTokens();

  const order: string[] = [];
  const byDoc = new Map<string, RetrievedChunk[]>();
  for (const ch of chunks) {
    const g = byDoc.get(ch.documentId);
    if (g) g.push(ch);
    else {
      byDoc.set(ch.documentId, [ch]);
      order.push(ch.documentId);
    }
  }

  const out: RetrievedChunk[] = [];
  for (const docId of order) {
    const group = byDoc.get(docId)!;
    const md = await downloadExtractMd(userId, docId, opts.mdCache, opts.downloadFn);
    if (md && estimateTokens(md) <= maxDocTokens) {
      const best = group.reduce((a, b) => (b.similarity > a.similarity ? b : a));
      out.push({
        id: `doc:${docId}`,
        documentId: docId,
        documentTitle: best.documentTitle,
        seq: 0,
        content: md,
        metadata: {},
        similarity: best.similarity,
      });
    } else {
      out.push(...group);
    }
  }
  return out;
}

/**
 * 从派生 markdown 中按标题路径抽取「节子树」：自匹配标题行起，至下一个同级或
 * 更高级标题止（含子小节与其标题行）。
 */
export function extractSection(
  markdown: string,
  headingPath: string[],
): string | null {
  if (headingPath.length === 0) return null;
  const target = headingPath.join("\n");
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const stack: Array<{ level: number; title: string }> = [];
  let capture: string[] | null = null;
  let captureLevel = 0;

  for (const line of lines) {
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      if (capture) {
        if (level <= captureLevel) return capture.join("\n").trim();
        capture.push(line);
        continue;
      }
      while (stack.length > 0 && stack[stack.length - 1].level >= level) {
        stack.pop();
      }
      stack.push({ level, title: h[2].trim() });
      if (stack.map((s) => s.title).join("\n") === target) {
        capture = [line];
        captureLevel = level;
      }
      continue;
    }
    if (capture) capture.push(line);
  }
  return capture ? capture.join("\n").trim() : null;
}

/**
 * 父节回填（small-to-big 对大文档的推广）：命中块带 headingPath 时，从派生 md
 * 把其所在节（子树）整体取回替换块内容。
 */
export async function expandChunksToSections(
  userId: string,
  chunks: RetrievedChunk[],
  opts: {
    maxSectionTokens?: number;
    mdCache?: Map<string, string>;
    downloadFn?: ExtractMdDownloader;
  } = {},
): Promise<RetrievedChunk[]> {
  if (chunks.length === 0) return chunks;
  const maxSection = opts.maxSectionTokens ?? sectionMaxTokens();

  const docsNeeding = new Set(
    chunks
      .filter((c) => (c.metadata.headingPath?.length ?? 0) > 0)
      .map((c) => c.documentId),
  );
  if (docsNeeding.size === 0) return chunks;

  const mdByDoc = new Map<string, string>();
  for (const docId of docsNeeding) {
    mdByDoc.set(
      docId,
      await downloadExtractMd(userId, docId, opts.mdCache, opts.downloadFn),
    );
  }

  const out: RetrievedChunk[] = [];
  const seenSection = new Map<string, RetrievedChunk>();
  for (const ch of chunks) {
    const path = ch.metadata.headingPath;
    if (!path || path.length === 0) {
      out.push(ch);
      continue;
    }
    const md = mdByDoc.get(ch.documentId) || "";
    const section = md ? extractSection(md, path) : null;
    if (!section || estimateTokens(section) > maxSection) {
      out.push(ch);
      continue;
    }
    const key = `${ch.documentId}\n${path.join("\n")}`;
    const existing = seenSection.get(key);
    if (existing) {
      existing.similarity = Math.max(existing.similarity, ch.similarity);
      continue;
    }
    const merged: RetrievedChunk = {
      id: `sec:${ch.documentId}:${path.join(" > ")}`,
      documentId: ch.documentId,
      documentTitle: ch.documentTitle,
      seq: ch.seq,
      content: section,
      metadata: { heading: path[path.length - 1], headingPath: path },
      similarity: ch.similarity,
    };
    seenSection.set(key, merged);
    out.push(merged);
  }
  return out;
}
