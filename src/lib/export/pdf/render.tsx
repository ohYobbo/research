/**
 * 导出渲染编排：markdown → IR → 引用编织 → @react-pdf → PDF Buffer。
 * 仅在服务端（Node runtime）调用，勿在客户端 bundle 里 import（会把 react-pdf 带进前端）。
 */
import { renderToBuffer } from "@react-pdf/renderer";
import type { SourceRef } from "@/lib/ai/types";
import { knownIndices, weaveCitations } from "../citations";
import type { IrDocument } from "../ir";
import { ResearchDocument } from "./document";
import { registerFonts } from "./fonts";

export interface RenderResearchPdfInput {
  /** 报告标题（由 resolveReportTitle 定出：回答自带 / LLM 生成 / 回退问题） */
  title: string;
  /** 回答正文 IR（若标题取自回答开头标题，此处已不含该标题块） */
  doc: IrDocument;
  /** 该轮引用来源 */
  sources?: SourceRef[];
  /** 生成日期（缺省取当前） */
  date?: Date;
}

/**
 * 纯渲染：IR + 标题 → PDF 字节。标题的定夺（含 LLM 生成）在上层 resolveReportTitle 完成，
 * 本模块不做解析、不碰网络——渲染可离线、可测。
 */
export async function renderResearchPdf(input: RenderResearchPdfInput): Promise<Buffer> {
  registerFonts();
  const ir = weaveCitations(input.doc, knownIndices(input.sources));
  const element = (
    <ResearchDocument
      title={input.title}
      dateText={formatDate(input.date ?? new Date())}
      doc={ir}
      sources={input.sources ?? []}
    />
  );
  return renderToBuffer(element);
}

function formatDate(d: Date): string {
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}
