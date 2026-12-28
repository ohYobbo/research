import { formatFromPath, toMarkdownBytes } from "@firecrawl/anydoc";
import type { Extractor, ExtractResult, SourceType } from "./types";
import { ExtractError } from "./types";

/**
 * anydoc（Firecrawl 开源、纯 Rust 本地库，napi 预编译产物）统一抽取
 * docx / xlsx / pptx / pdf / csv 为 GFM markdown：标题层级、表格（含合并
 * 单元格）、列表、脚注结构保真，PDF 走 pdf-inspector 从版式重建结构。
 * 原生模块经 next.config 的 serverExternalPackages 外部化，不进打包产物。
 *
 * txt/md 不在此处理（anydoc 不收纯文本；它们走 text.ts 的解码 + 乱码闸门）。
 */

/** 扩展名 → 归一化格式。也是本抽取器的 match 白名单（与 accept.ts 对齐）。 */
const FORMAT_BY_EXTENSION: Record<string, Exclude<SourceType, "txt" | "md">> = {
  ".docx": "docx",
  ".xlsx": "xlsx",
  ".pptx": "pptx",
  ".pdf": "pdf",
  ".csv": "csv",
};

function formatForName(name: string): Exclude<SourceType, "txt" | "md"> | null {
  const m = name.toLowerCase().match(/\.[^.]+$/);
  return (m && FORMAT_BY_EXTENSION[m[0]]) || null;
}

/**
 * anydoc 的 ConvertErrorCode → 用户可读 ExtractError。
 * `unsupported` 对 PDF 意味着「无文字层（扫描件/图片型）」——anydoc 文档明确
 * 此语义；对其它格式则是内容与声称格式不符。
 */
function toExtractError(e: unknown, format: SourceType): ExtractError {
  const code = (e as { code?: string } | null)?.code;
  const upper = format.toUpperCase();
  switch (code) {
    case "unsupported":
      return format === "pdf"
        ? new ExtractError(
            "该 PDF 疑似扫描件/图片型（未检测到文字层），当前版本暂不支持；OCR 能力将在后续版本提供",
          )
        : new ExtractError(`文件内容不是有效的 ${upper} 格式`);
    case "encrypted":
      return new ExtractError(
        `${upper} 文件已加密或设有打开密码，请解除保护后重试`,
      );
    case "resourceLimit":
      return new ExtractError(`${upper} 文件过于复杂，超出解析安全限制`);
    // malformed / missingPart / io 及未知错误：对用户都是「文件坏了」
    default:
      return new ExtractError(`${upper} 解析失败：文件损坏或格式不正确`);
  }
}

export const anydocExtractor: Extractor = {
  kind: "anydoc",
  match(name) {
    return formatForName(name) !== null;
  },
  async extract(buf, name) {
    const format = formatForName(name);
    if (!format) {
      // match 命中才会走到 extract，此分支只防御直接调用
      throw new ExtractError("不支持的文件类型");
    }
    let markdown: string;
    try {
      // 显式传扩展名对应的格式（formatFromPath 吃完整文件名；formatFromExtension
      // 只认 ".docx" 这类纯扩展名，传文件名会得 null）：与注册表的扩展名分发语义
      // 一致，且 csv 等无签名格式必须显式命名（anydoc 内容探测认不出它们）。
      markdown = await toMarkdownBytes(
        new Uint8Array(buf),
        formatFromPath(name),
      );
    } catch (e) {
      throw toExtractError(e, format);
    }
    const text = markdown.trim();
    // anydoc 对空文档返回空串而非报错（如空 body 的 docx、全空 sheet 的 xlsx），
    // 空内容闸门必须留在本层，防「静默入空库却状态 ready」
    if (!text) {
      throw new ExtractError(
        `${format.toUpperCase()} 未解析出文本内容（可能是空文档或纯图片）`,
      );
    }
    const result: ExtractResult = { text, format, warnings: [] };
    return result;
  },
};
