import type { SupabaseClient } from "@supabase/supabase-js";
import type { RetrievedChunk } from "@/lib/rag/retrieve";
import { estimateTokens } from "@/lib/rag/chunk";
import { STORAGE_BUCKET, extractMdPath } from "./storage";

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

// 全文投喂的「单篇」token 上限：与上传分流阈值同源（env RAG_FULLTEXT_MAX_TOKENS）。
const DEFAULT_FULLTEXT_MAX_TOKENS = 6000;
// 全文投喂「所有附件累计」token 预算：防多篇小文档叠加撑爆上下文窗口。
const DEFAULT_FULLTEXT_MAX_TOTAL_TOKENS = 12000;
// 末篇截断后若剩余额度不足此 token 数，则整篇放弃（碎片无价值）。
const MIN_CLIP_TOKENS = 100;
// 父节回填的「单节」token 上限：超过则维持命中块（整节塞不进就别塞，块自身仍有效）。
const DEFAULT_SECTION_MAX_TOKENS = 2000;

/** env 正整数解析：非法/非正数回落默认值。 */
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

/**
 * 下载派生 md（失败一律降级为空串，绝不抛出）。cache 供同一次检索的多个回填
 * 阶段（小文档整篇 + 大文档父节）共享，一个文档只下载一次。
 */
async function downloadExtractMd(
  supabase: SupabaseClient,
  userId: string,
  docId: string,
  cache?: Map<string, string>,
): Promise<string> {
  const cached = cache?.get(docId);
  if (cached !== undefined) return cached;
  let md = "";
  try {
    const { data: blob, error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .download(extractMdPath(userId, docId));
    if (!error && blob) md = (await blob.text()).trim();
  } catch {
    md = "";
  }
  cache?.set(docId, md);
  return md;
}

/**
 * 取约 approxTokens 量级的前缀：按字符切。利用 estimateTokens 下「每字符 ≤1 token」
 * （CJK 1/字、其余 4 字/token）的性质，前 approxTokens 个字符的 token 数必 ≤ approxTokens，
 * 故按字符切一定不超预算（CJK 约等、拉丁文偏保守）。
 */
function clipToTokens(text: string, approxTokens: number): string {
  return text.slice(0, approxTokens);
}

interface DocRow {
  id: string;
  title: string;
  chunk_count: number | null;
}

/**
 * 全文投喂：从会话附件中挑「已 ready 且未入 RAG（chunk_count=0）」的文档，读其派生
 * markdown 全文。已入 RAG 的大文档（chunk_count>0）走 knowledge_search，不在此列。
 *
 * 累计 token 超预算时：末篇截断到剩余额度并标 clipped；额度过小则整篇放弃，且其后
 * 所有候选一律记入 omittedTitles——由上层点名告知模型/用户，而非静默丢弃。
 *
 * 任何查询/下载失败都降级为「少一篇或空」，绝不因附件问题打断对话。
 */
export async function loadFulltextAttachments(
  supabase: SupabaseClient,
  userId: string,
  docIds: string[],
  opts: { maxTotalTokens?: number } = {},
): Promise<FulltextResult> {
  if (docIds.length === 0) return { docs: [], omittedTitles: [], truncated: false };
  const maxTotal = opts.maxTotalTokens ?? maxTotalTokens();

  // 查附件里 ready 的文档（RLS 限本人；显式 eq user_id 作纵深防御）
  const { data, error } = await supabase
    .from("documents")
    .select("id, title, chunk_count")
    .in("id", docIds)
    .eq("user_id", userId)
    .eq("status", "ready");
  if (error || !data) return { docs: [], omittedTitles: [], truncated: false };

  const candidates = (data as DocRow[]).filter(
    (d) => (d.chunk_count ?? 0) === 0,
  );

  const docs: FulltextDoc[] = [];
  const omittedTitles: string[] = [];
  let total = 0;
  let budgetFull = false; // 预算耗尽后：其余候选点名省略，不再下载
  for (const d of candidates) {
    if (budgetFull) {
      omittedTitles.push(d.title);
      continue;
    }

    const { data: blob, error: dlErr } = await supabase.storage
      .from(STORAGE_BUCKET)
      .download(extractMdPath(userId, d.id));
    if (dlErr || !blob) continue; // 派生文件缺失（旧文档等）→ 跳过，不打断
    const md = (await blob.text()).trim();
    if (!md) continue;

    const tokens = estimateTokens(md);
    if (total + tokens <= maxTotal) {
      docs.push({ docId: d.id, title: d.title, markdown: md, clipped: false });
      total += tokens;
      continue;
    }
    // 超预算：末篇截断到剩余额度（额度过小则整篇省略），之后额度视为耗尽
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
 * 「整篇 ≤ 阈值」的小文档，用整篇派生 md 合并成单个来源替换其全部命中块；大文档
 * 维持只回命中块不变。
 *
 * 动机：文件库文档一律入 RAG，小文档只回单块会白交召回损失（本可整篇塞进上下文）。
 * 检索仍在小块上做（精度不变），仅在回填阶段把小文档还原成整篇，逼近全文投喂质量。
 *
 * 取不到整篇 md（缺失/下载失败）时保留原命中块降级，绝不因回填失败丢检索结果。
 */
export async function expandSmallDocsToFulltext(
  supabase: SupabaseClient,
  userId: string,
  chunks: RetrievedChunk[],
  opts: { maxDocTokens?: number; mdCache?: Map<string, string> } = {},
): Promise<RetrievedChunk[]> {
  if (chunks.length === 0) return chunks;
  const maxDocTokens = opts.maxDocTokens ?? fulltextMaxTokens();

  // 按 documentId 分组，保留首次命中的顺序（即相似度排序）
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
    const md = await downloadExtractMd(supabase, userId, docId, opts.mdCache);
    if (md && estimateTokens(md) <= maxDocTokens) {
      // 组内最高相似度代表该文档整体命中强度，用作合成来源的排序/展示依据
      const best = group.reduce((a, b) => (b.similarity > a.similarity ? b : a));
      out.push({
        id: `doc:${docId}`, // 稳定去重键（真实 chunk id 为 uuid，不以 doc: 开头）
        documentId: docId,
        documentTitle: best.documentTitle,
        seq: 0,
        content: md,
        metadata: {}, // 整篇回填无单一章节
        similarity: best.similarity,
      });
    } else {
      out.push(...group); // 大文档或取不到全文：维持原命中块
    }
  }
  return out;
}

/**
 * 从派生 markdown 中按标题路径抽取「节子树」：自匹配标题行起，至下一个同级或
 * 更高级标题止（含子小节与其标题行）。找不到该路径返回 null；同路径重复时取
 * 首次出现。与 chunk.ts 的标题层级栈同语义，headingPath 才能对得上。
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
        capture.push(line); // 子小节标题属于子树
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
 * 把其所在节（子树）整体取回替换块内容——长节被切成多块导致的上下文残缺由此补全。
 * 同一节的多个命中合并为一项（取首位命中的位置与最高相似度）。
 *
 * 不动的：无 headingPath 的项（前言块、小文档整篇回填的 `doc:` 合成项）；
 * 节超阈值（RAG_SECTION_MAX_TOKENS，默认 2000）或取不到 md/找不到节的，
 * 保留原命中块降级——绝不因回填失败丢检索结果。
 */
export async function expandChunksToSections(
  supabase: SupabaseClient,
  userId: string,
  chunks: RetrievedChunk[],
  opts: { maxSectionTokens?: number; mdCache?: Map<string, string> } = {},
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
      await downloadExtractMd(supabase, userId, docId, opts.mdCache),
    );
  }

  const out: RetrievedChunk[] = [];
  // 节 key → 已合成项：同节的后续命中只并入相似度，不再重复占位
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
      // 稳定去重键（真实 chunk id 为 uuid，不以 sec: 开头），同节多命中共用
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
