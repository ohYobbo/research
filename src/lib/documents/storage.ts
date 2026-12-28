import type { SourceType } from "./extract/types";

/** 私有对象存储桶名（原文件 + 派生 markdown 同桶，靠首层 user_id 做 RLS 隔离）。 */
export const STORAGE_BUCKET = "documents";

/** 原文件路径：首层 = user_id（存储 RLS 据此隔离），扩展名 = 归一化后的格式。 */
export function originalPath(
  userId: string,
  documentId: string,
  format: SourceType,
): string {
  return `${userId}/${documentId}.${format}`;
}

/**
 * 解析派生 markdown 的路径：与原文件同目录，固定后缀 `.extract.md`。
 * 二进制原文（docx/xlsx/pdf）chat 无法直接读，故解析后另存一份归一化 markdown，
 * 供「全文投喂」读取与将来重分块。上传写入、chat 读取、删除清理三处共用此约定。
 */
export function extractMdPath(userId: string, documentId: string): string {
  return `${userId}/${documentId}.extract.md`;
}
