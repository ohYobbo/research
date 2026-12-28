/**
 * 上传文件类型的单一事实源（纯常量，无运行时依赖，前端与服务端共用）。
 * 抽取器注册表（extract/）按扩展名分发，此处扩展名须与各抽取器 match 保持一致。
 */

export type SourceType =
  | "txt"
  | "md"
  | "docx"
  | "xlsx"
  | "pptx"
  | "pdf"
  | "csv";

/** 支持上传的扩展名（服务端白名单提示 / 前端展示与图标）。 */
export const SUPPORTED_UPLOAD_EXTENSIONS = [
  ".txt",
  ".md",
  ".docx",
  ".xlsx",
  ".pptx",
  ".pdf",
  ".csv",
] as const;

/** input[type=file] 的 accept 值：扩展名 + MIME，兼容各系统的文件选择器。 */
export const UPLOAD_ACCEPT = [
  ".txt",
  ".md",
  ".docx",
  ".xlsx",
  ".pptx",
  ".pdf",
  ".csv",
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
].join(",");
