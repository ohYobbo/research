import type { Extractor, ExtractResult, SourceType } from "./types";
import { ExtractError } from "./types";
import { SUPPORTED_UPLOAD_EXTENSIONS } from "../accept";
import { textExtractor } from "./text";
import { anydocExtractor } from "./anydoc";

export type { Extractor, ExtractResult, SourceType };
export { ExtractError, MIME_BY_FORMAT } from "./types";
export { looksGarbled } from "./text";

// 扩展名互斥，顺序无关：anydoc 收所有二进制/结构化格式，text 收 txt/md
const EXTRACTORS: Extractor[] = [anydocExtractor, textExtractor];

/** 支持的上传扩展名：从 accept.ts（前后端共用的单一事实源）转出。 */
export const SUPPORTED_EXTENSIONS = SUPPORTED_UPLOAD_EXTENSIONS;

/** 白名单错误文案：从单一事实源生成，避免与 accept.ts 漂移。 */
export const UNSUPPORTED_TYPE_MESSAGE = `不支持的文件类型，仅支持 ${SUPPORTED_UPLOAD_EXTENSIONS.join(" / ")}`;

/** 按文件名找抽取器；无匹配返回 null。 */
export function findExtractor(name: string): Extractor | null {
  return EXTRACTORS.find((e) => e.match(name)) ?? null;
}

/**
 * 按文件名分发抽取，产出归一化 markdown。
 * 无匹配 / 抽取失败 / 质量不达标均抛 ExtractError（message 可直接作 400 文案）。
 */
export async function extractDocument(
  name: string,
  buf: Buffer,
): Promise<ExtractResult> {
  const extractor = findExtractor(name);
  if (!extractor) {
    throw new ExtractError(UNSUPPORTED_TYPE_MESSAGE);
  }
  return extractor.extract(buf, name);
}
