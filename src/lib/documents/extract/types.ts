/**
 * 抽取器层：把上传的二进制/文本统一抽成「归一化 markdown」，作为下游
 * RAG 切块、全文投喂、派生 .md 持久化的唯一产物。下游全程文本无关，
 * 只要这里吐出 markdown，chunkDocument/embedTexts 一行不用改。
 */

import type { SourceType } from "../accept";
export type { SourceType };

/** 原文件入对象存储时的 contentType（供下载/预览正确识别，取代此前固定的 text/plain）。 */
export const MIME_BY_FORMAT: Record<SourceType, string> = {
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  pdf: "application/pdf",
};

export interface ExtractResult {
  /** 归一化 markdown：喂 RAG / 全文投喂 / 存派生 .md 的唯一产物 */
  text: string;
  /** 实际判定的格式（txt/md 由扩展名细分） */
  format: SourceType;
  /** 降级提示（如「表格结构可能丢失」），非致命，供响应可选透传 */
  warnings: string[];
}

/**
 * 抽取失败 / 质量不达标：message 为「用户可读理由」，可直接作为 400 文案。
 * 与 route 层的通用 500（数据层错误脱敏）区分——这类是入参/内容问题，允许透传原因。
 */
export class ExtractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExtractError";
  }
}

export interface Extractor {
  /** 调试/日志名 */
  readonly kind: string;
  /** 是否由本抽取器处理该文件（按扩展名判断，与前端 accept 白名单一致） */
  match(name: string): boolean;
  /** 抽取为归一化 markdown；失败或质量不达标抛 ExtractError（带用户可读理由） */
  extract(buf: Buffer, name: string): Promise<ExtractResult>;
}
