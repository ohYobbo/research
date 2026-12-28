/**
 * 导出文件名工具：由报告标题生成安全文件名，并按 RFC 5987 构造 Content-Disposition（支持中文名）。
 */

/** 匹配未配对的代理码元（孤立高代理或孤立低代理）；用于剔除会让 encodeURIComponent 抛错的残片。 */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** 由报告标题生成文件名主体（不含扩展名）：去非法字符、压空白、截断，空则回退。 */
export function exportBaseName(title: string): string {
  const cleaned = title
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\/:*?"<>| -]/g, "");
  // 按码点截断（Array.from 以码点迭代），避免把 emoji/生僻字的代理对从中间切断，
  // 留下孤立高代理 → 下游 contentDisposition 的 encodeURIComponent 抛 URIError → 接口 500。
  const truncated = Array.from(cleaned).slice(0, 40).join("");
  return truncated.length > 0 ? truncated : "研究报告";
}

/** YYYYMMDD 日期戳 */
export function dateStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

/**
 * 构造 Content-Disposition：filename* 走 UTF-8 百分号编码（支持中文名），
 * 并给纯 ASCII 的 filename 作为老客户端回退。
 */
export function contentDisposition(baseName: string, ext = "pdf"): string {
  // 兜底剔除任何未配对代理码元（如上游传入本身就残缺的 baseName），
  // 否则 encodeURIComponent 会抛 URIError。exportBaseName 已按码点截断，这里是防御性二道闸。
  const safeBase = baseName.replace(LONE_SURROGATE, "");
  const full = `${safeBase}.${ext}`;
  const ascii = safeBase.replace(/[^\x20-\x7E]/g, "").replace(/["\\]/g, "").trim() || "export";
  const encoded = encodeURIComponent(full).replace(
    /['()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `attachment; filename="${ascii}.${ext}"; filename*=UTF-8''${encoded}`;
}
