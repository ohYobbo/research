import {
  asRecord,
  type FetchLike,
  safeHttpUrl,
  text,
} from "@/lib/search/redfox-common";

import {
  type AiHotEntry,
  type AiHotResult,
  type AiHotView,
  aiHotViewMeta,
} from "./types";

/**
 * AI HOT 公开 API 的服务端客户端（匿名只读，无需 key）。
 *
 * 挂在「用户点开抽屉正在等」的链路上，所以按 app/ 层规范 #1 卡死两件事：
 * **显式 8s 超时**、**不重试**。拿不到就抛错，由路由兜成 502、面板显示错误态——
 * AI 热点是锦上添花的入口，绝不允许它把等待拖成网关超时。
 */

const DEFAULT_BASE = "https://aihot.virxact.com";
/** 与 Redfox 客户端同一档预算：用户在等，8s 拿不到就该降级 */
const FETCH_TIMEOUT_MS = 8_000;

/**
 * 与上游 `Cache-Control: s-maxage` 对齐（实探：hot-topics 300s、items 60s）。
 * 上游文档写明这是任何客户端能达到的新鲜度下限——比它更勤只会拿到同一份共享缓存副本，
 * 白费一次请求。所以这里不是"我们想缓多久"，而是"上游本来就只有这么新"。
 */
const REVALIDATE_SECONDS = { "hot-topics": 300, items: 60 } as const;

/** 条目流固定取近 7 天前 50 条：抽屉一屏滚得完，再多是噪音 */
const ITEMS_WINDOW = "7d";
const ITEMS_LIMIT = 50;

/** 外部文本的长度上限：卡片上标题一行截断、来源一行，取值给足余量即可 */
const MAX_TITLE_CHARS = 200;
const MAX_SOURCE_CHARS = 80;

export interface FetchAiHotOptions {
  signal?: AbortSignal;
  /** 仅测试注入；默认全局 fetch */
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

function baseUrl(): string {
  return process.env.AIHOT_API_BASE || DEFAULT_BASE;
}

/**
 * 把「调用方的取消」和「我们的超时」合成一个信号。
 *
 * 不用 `AbortSignal.any` + `AbortSignal.timeout`：那样超时计时器会跟着 signal 活到 GC，
 * 而这里请求一结束就得 `cancel()` 掉，否则每次调用都留一个 8s 的挂起 timer。
 */
function withTimeout(ms: number, external?: AbortSignal) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error(`AI 热点请求超时（${ms}ms）`)),
    ms,
  );
  const onAbort = () => controller.abort(external?.reason);
  if (external) {
    if (external.aborted) onAbort();
    else external.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cancel: () => {
      clearTimeout(timer);
      external?.removeEventListener("abort", onAbort);
    },
  };
}

/** 原文链接优先，缺失时回退站内页；两者都不是 http(s) 就当没有链接 */
function pickUrl(links: unknown): string {
  const record = asRecord(links);
  if (!record) return "";
  return safeHttpUrl(record.original) || safeHttpUrl(record.aihot);
}

function pickSource(source: unknown): string {
  const record = asRecord(source);
  return record ? text(record.name, MAX_SOURCE_CHARS) : "";
}

/** `hot-topics` 条目 → 卡片。热度信号是 sourceCount（几个独立信源在报） */
function toTopicEntry(raw: unknown): AiHotEntry | null {
  const record = asRecord(raw);
  if (!record) return null;
  const title = text(record.title, MAX_TITLE_CHARS);
  if (!title) return null;

  const url = pickUrl(record.links);
  const source = pickSource(record.source);
  const count = record.sourceCount;
  const timestamp = text(record.latestAt, 40);
  return {
    id: text(record.id, 64) || title,
    title,
    ...(url ? { url } : {}),
    ...(source ? { source } : {}),
    ...(typeof count === "number" && Number.isFinite(count) && count > 0
      ? { sourceCount: count }
      : {}),
    ...(timestamp ? { timestamp } : {}),
  };
}

/**
 * `items` 条目 → 卡片。时间取发布时间，没有就用收录时间。
 *
 * 上游的 `summary`（中文摘要）**刻意不取**：卡片版式统一成「序号 + 标题 + 来源」后
 * 它没有落脚处，见 `types.ts` 上 AiHotEntry 的说明。
 */
function toItemEntry(raw: unknown): AiHotEntry | null {
  const record = asRecord(raw);
  if (!record) return null;
  const title = text(record.title, MAX_TITLE_CHARS);
  if (!title) return null;

  const url = pickUrl(record.links);
  const source = pickSource(record.source);
  const timestamp =
    text(record.publishedAt, 40) || text(record.discoveredAt, 40);
  return {
    id: text(record.id, 64) || title,
    title,
    ...(url ? { url } : {}),
    ...(source ? { source } : {}),
    ...(timestamp ? { timestamp } : {}),
  };
}

function buildUrl(view: AiHotView): string {
  const meta = aiHotViewMeta(view);
  const base = baseUrl().replace(/\/+$/, "");
  if (meta.endpoint === "hot-topics") return `${base}/api/v1/hot-topics`;

  const params = new URLSearchParams({
    window: ITEMS_WINDOW,
    limit: String(ITEMS_LIMIT),
  });
  // category 只用于拼请求；回来的数据不按它二次校验（上游要求容忍未来新增值）
  if (meta.category) params.set("category", meta.category);
  return `${base}/api/v1/items?${params.toString()}`;
}

/**
 * 拉取某个视图的数据。
 *
 * 失败（网络 / 超时 / 非 2xx / 响应不是 JSON）一律抛错——**不返回空列表**：
 * 空列表和"上游挂了"在面板上是两种截然不同的话，把故障说成"今天没有 AI 热点"
 * 是在编内容。
 */
export async function fetchAiHot(
  view: AiHotView,
  options: FetchAiHotOptions = {},
): Promise<AiHotResult> {
  const meta = aiHotViewMeta(view);
  const fetchImpl = options.fetchImpl ?? (fetch as FetchLike);
  const { signal, cancel } = withTimeout(
    options.timeoutMs ?? FETCH_TIMEOUT_MS,
    options.signal,
  );

  // 超时必须罩住**读完 body** 为止，不能拿到响应头就解除：
  // 上游头发得快、body 卡住的情况下，只罩 fetch 等于没有超时。
  let payload: Record<string, unknown> | null;
  try {
    const res = await fetchImpl(buildUrl(view), {
      headers: { accept: "application/json" },
      signal,
      // 交给 Next 数据缓存，窗口对齐上游 s-maxage
      next: { revalidate: REVALIDATE_SECONDS[meta.endpoint] },
    } as RequestInit);
    if (!res.ok) {
      throw new Error(`AI 热点获取失败（${res.status}）`);
    }
    payload = asRecord(await res.json());
  } finally {
    cancel();
  }

  const rawItems = Array.isArray(payload?.items) ? payload.items : [];
  const map = meta.endpoint === "hot-topics" ? toTopicEntry : toItemEntry;
  const entries = rawItems
    .map(map)
    .filter((entry): entry is AiHotEntry => entry !== null);

  return { view, entries };
}
