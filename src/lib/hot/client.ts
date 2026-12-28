import type { HotTopicsResult } from "./query";

/**
 * 浏览器侧读热榜。失败时抛错，调用方负责降级展示——
 * 热榜是锦上添花的入口，拿不到就说拿不到，绝不编内容顶上。
 */
export async function fetchHotTopics(opts?: {
  topN?: number;
  signal?: AbortSignal;
}): Promise<HotTopicsResult> {
  const qs = opts?.topN ? `?topN=${opts.topN}` : "";
  const res = await fetch(`/api/hot${qs}`, {
    cache: "no-store",
    ...(opts?.signal ? { signal: opts.signal } : {}),
  });
  if (!res.ok) throw new Error(`读取社媒热榜失败（${res.status}）`);
  return (await res.json()) as HotTopicsResult;
}
