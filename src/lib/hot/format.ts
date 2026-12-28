/**
 * 热度数值的**展示**格式化：把上游各不相同的写法统一成「N 万热度」。
 *
 * 只在 UI 用，**不动 API 与给模型的 payload**。这条边界是刻意的：
 * `lib/hot/types.ts` 那条红线（不把上游热度折算成统一数字）针对的是**模型**——
 * 一旦模型看到统一单位，它就会理直气壮地跨平台比较甚至加总，而这些数字的口径
 * 根本不同（百度是热搜指数、知乎是热度值、小红书是当日新增互动量）。
 * 人看一屏榜单需要的是「一眼可扫」，模型需要的是「别被骗」，两者要的不是同一件事，
 * 所以格式化留在视图层，`queryHotTopics` 仍然原样交付上游原文。
 *
 * 解析不了的一律**原样透出**（绝不猜、绝不填 0）。
 */

/** `20w+` / `98 万热度` / `1.2亿` / `996237` / `3,456,789` 都从这里进 */
const HOT_VALUE_RE = /^\s*([\d,]+(?:\.\d+)?)\s*(亿|万|[wW])?\s*(\+)?/;

interface ParsedHot {
  /** 归一到「万」为单位的数值 */
  wan: number;
  /** 上游自己带的约等号（`20w+` 的那个 +），代表「以上」，不能丢 */
  approx: boolean;
}

function parseHotValue(raw: string): ParsedHot | null {
  const m = HOT_VALUE_RE.exec(raw);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(n) || n < 0) return null;
  const unit = m[2];
  const wan = unit === "亿" ? n * 10000 : unit ? n : n / 10000;
  return { wan, approx: m[3] === "+" };
}

/** 万位数字的显示精度：上百万时小数没有信息量，百位以内保留一位 */
function formatWan(wan: number): string {
  if (wan >= 100) return String(Math.round(wan));
  const rounded = Math.round(wan * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * `996237` → `99.6万热度`；`98 万热度` → `98万热度`；`20w+` → `20万+热度`。
 *
 * 不足 1 万的不硬凑成「0.0万」——那是把小数字四舍五入成谎话，直接给原值加「热度」。
 */
export function formatHotValue(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const parsed = parseHotValue(trimmed);
  if (!parsed) return trimmed;
  if (parsed.wan < 1) {
    return `${Math.round(parsed.wan * 10000)}热度`;
  }
  return `${formatWan(parsed.wan)}万${parsed.approx ? "+" : ""}热度`;
}
