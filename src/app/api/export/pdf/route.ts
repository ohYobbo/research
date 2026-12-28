/**
 * 导出当前一轮研究回答为 PDF。POST { question, answer, sources? } → application/pdf 直接下载。
 * 后端渲染（@react-pdf/renderer），需 Node runtime；仅登录用户可用。
 */
import { createClient } from "@/lib/supabase/server";
import type { SourceRef } from "@/lib/ai/types";
import { renderResearchPdf } from "@/lib/export/pdf/render";
import { resolveReportTitle } from "@/lib/export/report-title";
import { contentDisposition, dateStamp, exportBaseName } from "@/lib/export/filename";

export const runtime = "nodejs";

// 研究长文约 15000–30000 字，留足余量 + 防滥用
const MAX_ANSWER_CHARS = 120_000;
const MAX_QUESTION_CHARS = 2_000;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

interface ExportBody {
  question?: unknown;
  answer?: unknown;
  sources?: unknown;
}

/** 只挑白名单字段，避免脏字段进渲染；content 不需要（PDF 来源区不展示片段）故丢弃 */
function asSources(v: unknown): SourceRef[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: SourceRef[] = [];
  for (const item of v) {
    if (!item || typeof item !== "object") continue;
    const s = item as Record<string, unknown>;
    if (typeof s.index !== "number" || typeof s.title !== "string") continue;
    const ref: SourceRef = { index: s.index, title: s.title };
    if (s.kind === "web" || s.kind === "doc") ref.kind = s.kind;
    if (typeof s.url === "string") ref.url = s.url;
    if (typeof s.publishedDate === "string") ref.publishedDate = s.publishedDate;
    if (typeof s.docId === "string") ref.docId = s.docId;
    if (typeof s.section === "string") ref.section = s.section;
    out.push(ref);
  }
  return out;
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "未登录" }, 401);

  let body: ExportBody;
  try {
    body = (await req.json()) as ExportBody;
  } catch {
    return json({ error: "请求体不是合法 JSON" }, 400);
  }

  const answer = typeof body.answer === "string" ? body.answer : "";
  if (!answer.trim()) return json({ error: "缺少可导出的回答内容" }, 400);
  if (answer.length > MAX_ANSWER_CHARS) return json({ error: "回答内容过长，无法导出" }, 413);

  const question =
    typeof body.question === "string" ? body.question.slice(0, MAX_QUESTION_CHARS) : "";
  const sources = asSources(body.sources);

  let pdf: Buffer;
  let title: string;
  try {
    // 定题：回答自带文档级标题则取用（并从正文去重），否则 LLM 生成，再不济回退问题。
    // LLM 侧任何失败都已在内部回退，不会因此让导出失败。
    const resolved = await resolveReportTitle(question, answer, { signal: req.signal });
    title = resolved.title;
    pdf = await renderResearchPdf({ title, doc: resolved.doc, sources });
  } catch (e) {
    console.error("PDF 导出失败", e);
    return json({ error: "PDF 生成失败，请稍后重试" }, 500);
  }

  // 文件名与报告标题一致
  const filename = `${exportBaseName(title)}-${dateStamp(new Date())}`;
  return new Response(new Uint8Array(pdf), {
    status: 200,
    headers: {
      "content-type": "application/pdf",
      "content-disposition": contentDisposition(filename),
      "content-length": String(pdf.byteLength),
      "cache-control": "no-store",
    },
  });
}
