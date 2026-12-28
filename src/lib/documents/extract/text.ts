import type { Extractor, ExtractResult, SourceType } from "./types";
import { ExtractError } from "./types";

// 编码质量检测阈值：U+FFFD（替换字符）码点占比超过 1% 视为乱码。
// GBK/Big5 等按 UTF-8 强解码时大量字节序列非法，替换字符占比远超此阈值；
// 正常 UTF-8 文本即使偶发损坏也远低于 1%。（自 route.ts 迁移至此，供各抽取器复用）
const REPLACEMENT_CHAR_RATIO = 0.01;

const CODE_NUL = 0x0000; // NUL：二进制文件特征
const CODE_REPLACEMENT = 0xfffd; // U+FFFD 替换字符

/**
 * 检测按 UTF-8 解码的产物是否为乱码：含 NUL（二进制特征）或替换字符占比超阈。
 * 此前乱码会直接入库并被嵌入，状态却显示 ready，用户只会感知「检索答非所问」。
 */
export function looksGarbled(text: string): boolean {
  let total = 0;
  let bad = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code === CODE_NUL) return true;
    total++;
    if (code === CODE_REPLACEMENT) bad++;
  }
  return total > 0 && bad / total > REPLACEMENT_CHAR_RATIO;
}

/** 纯文本 / markdown：直接 UTF-8 解码，保持原有语义（乱码拦截 + 空内容拦截）。 */
export const textExtractor: Extractor = {
  kind: "text",
  match(name) {
    const l = name.toLowerCase();
    return l.endsWith(".txt") || l.endsWith(".md");
  },
  async extract(buf, name) {
    const text = buf.toString("utf8");
    if (looksGarbled(text)) {
      throw new ExtractError(
        "文件不是有效的 UTF-8 文本（检测到乱码），请转存为 UTF-8 编码后重试",
      );
    }
    if (!text.trim()) throw new ExtractError("文档内容为空");
    const format: SourceType = name.toLowerCase().endsWith(".md") ? "md" : "txt";
    const result: ExtractResult = { text, format, warnings: [] };
    return result;
  },
};
