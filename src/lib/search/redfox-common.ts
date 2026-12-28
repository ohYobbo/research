/**
 * Redfox API 客户端的公共层。
 *
 * xhs（小红书热笔记）与 gzh（公众号爆款）走同一个供应商、同一套鉴权与错误语义，
 * 差别只在端点、入参与字段映射。公共部分收在这里，新增数据源只写「端点 + 规范化」。
 *
 * 两条硬约束对所有 Redfox 客户端一致（都挂在用户正在等的对话链路上）：
 * - 显式超时预算，默认 8s；
 * - 不重试（重试会把最坏等待翻倍，而降级代价只是这一次没有参考数据）。
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const REDFOX_API_BASE = "https://redfox.hk/story/api";
/** Redfox 侧固定返回 50 条，pageSize 传什么都不生效（xhs/gzh 均已实测） */
export const REDFOX_PAGE_SIZE = 50;
export const DEFAULT_TIMEOUT_MS = 8_000;
export const DEFAULT_LOOKBACK_DAYS = 7;
export const MAX_LOOKBACK_DAYS = 30;

export interface RedfoxDateRange {
  startDate: string;
  endDate: string;
}

export interface RedfoxRequestOptions {
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  now?: Date;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

export function text(value: unknown, maxChars: number): string {
  return typeof value === "string" ? value.trim().slice(0, maxChars) : "";
}

/** 数字规范化：兼容 "1.2w" / "10万" / "100,001" / "100001+" 等供应商写法 */
export function count(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value !== "string") return 0;
  const normalized = value.replace(/[+,]/g, "").trim().toLowerCase();
  const multiplier =
    normalized.endsWith("w") || normalized.endsWith("万") ? 10_000 : 1;
  const numeric = Number(
    multiplier === 1 ? normalized : normalized.slice(0, -1),
  );
  return Number.isFinite(numeric) ? numeric * multiplier : 0;
}

/** 只放行 http(s)，挡掉 javascript: / data: 等协议（链接会渲染进前端） */
export function safeHttpUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : "";
  } catch {
    return "";
  }
}

export function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function shiftUtcDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

export function parseIsoDate(value: string, field: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${field} 必须是 YYYY-MM-DD`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || formatDate(parsed) !== value) {
    throw new Error(`${field} 不是有效日期`);
  }
  return parsed;
}

/** 解析并校验查询区间：默认回看 7 天，最早不得早于 30 天前，不得查未来 */
export function resolveDateRange(
  input: { startDate?: string; endDate?: string },
  now: Date,
): RedfoxDateRange {
  const today = parseIsoDate(formatDate(now), "当前日期");
  const end = input.endDate ? parseIsoDate(input.endDate, "endDate") : today;
  const start = input.startDate
    ? parseIsoDate(input.startDate, "startDate")
    : shiftUtcDays(end, -DEFAULT_LOOKBACK_DAYS);
  const earliest = shiftUtcDays(today, -MAX_LOOKBACK_DAYS);

  if (end > today) throw new Error("endDate 不得晚于当前日期");
  if (start < earliest) throw new Error("startDate 只能查询最近 30 天");
  if (start > end) throw new Error("startDate 不得晚于 endDate");

  return { startDate: formatDate(start), endDate: formatDate(end) };
}

/**
 * 把上游 signal 与超时合成一个 signal。超时与「用户取消」要能区分开——
 * 前者是我们自己的预算到点，后者是用户主动断开，错误文案不同。
 */
export function createAbortBudget(
  upstream: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void; timedOut: () => boolean } {
  const controller = new AbortController();
  let didTimeOut = false;
  const abortFromUpstream = () => controller.abort(upstream?.reason);
  if (upstream?.aborted) abortFromUpstream();
  else upstream?.addEventListener("abort", abortFromUpstream, { once: true });
  const timer = setTimeout(() => {
    didTimeOut = true;
    controller.abort(new DOMException("timeout", "TimeoutError"));
  }, timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      upstream?.removeEventListener("abort", abortFromUpstream);
    },
    timedOut: () => didTimeOut,
  };
}

/**
 * 发一次 Redfox 请求并取回 `data`。
 * 鉴权、超时、不重试、错误语义统一在这里，各客户端只负责解析 data。
 *
 * 返回类型是 unknown：多数端点的 `data` 是对象（`postRedfox` 会替调用方断言），
 * 但 `cozeSkill/getXhsCozeSkillDataOne` 的 `data` 直接是数组，所以底层不能预设形状。
 */
async function requestRedfox(
  endpoint: string,
  init: { method: "GET" | "POST"; body?: Record<string, unknown>; query?: Record<string, string> },
  options: RedfoxRequestOptions,
): Promise<unknown> {
  const apiKey = process.env.REDFOX_API_KEY;
  if (!apiKey) throw new Error("未配置 REDFOX_API_KEY");

  const fetchImpl = options.fetchImpl ?? (fetch as FetchLike);
  const budget = createAbortBudget(
    options.signal,
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  );
  const qs = init.query ? `?${new URLSearchParams(init.query)}` : "";

  let response: Response;
  try {
    response = await fetchImpl(`${REDFOX_API_BASE}/${endpoint}${qs}`, {
      method: init.method,
      headers: {
        ...(init.body ? { "content-type": "application/json" } : {}),
        "X-API-KEY": apiKey,
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      signal: budget.signal,
    });
  } catch (error) {
    budget.cleanup();
    if (budget.timedOut()) throw new Error("Redfox API 请求超时");
    if (budget.signal.aborted) throw new Error("Redfox API 请求已取消");
    throw new Error(
      `Redfox API 请求失败：${error instanceof Error ? error.message : "未知错误"}`,
    );
  }

  try {
    if (!response.ok) {
      throw new Error(`Redfox API HTTP 错误：${response.status}`);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      if (budget.timedOut()) throw new Error("Redfox API 请求超时");
      if (budget.signal.aborted) throw new Error("Redfox API 请求已取消");
      throw new Error("Redfox API 响应不是合法 JSON");
    }
    const root = asRecord(payload);
    if (!root || root.code !== 2000) {
      throw new Error("Redfox API 业务错误");
    }
    return root.data;
  } finally {
    budget.cleanup();
  }
}

/** POST 一次并取回 `data` 对象（`data` 不是对象即视为响应格式错误） */
export async function postRedfox(
  endpoint: string,
  body: Record<string, unknown>,
  options: RedfoxRequestOptions,
): Promise<Record<string, unknown>> {
  const data = asRecord(
    await requestRedfox(endpoint, { method: "POST", body }, options),
  );
  if (!data) throw new Error("Redfox API 响应格式错误");
  return data;
}

/** GET 一次并取回 `data` 数组（`data` 不是数组即视为响应格式错误） */
export async function getRedfoxArray(
  endpoint: string,
  query: Record<string, string>,
  options: RedfoxRequestOptions,
): Promise<unknown[]> {
  const data = await requestRedfox(endpoint, { method: "GET", query }, options);
  if (!Array.isArray(data)) throw new Error("Redfox API 响应格式错误");
  return data;
}
