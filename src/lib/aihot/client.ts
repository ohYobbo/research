import type { AiHotResult, AiHotView } from "./types";

/**
 * 浏览器侧读 AI 热点。失败时抛错，调用方负责降级展示——
 * 与热榜 `fetchHotTopics` 同一个契约：拿不到就说拿不到，绝不编内容顶上。
 */
export async function fetchAiHot(opts: {
  view: AiHotView;
  signal?: AbortSignal;
}): Promise<AiHotResult> {
  const res = await fetch(`/api/aihot?view=${encodeURIComponent(opts.view)}`, {
    cache: "no-store",
    ...(opts.signal ? { signal: opts.signal } : {}),
  });
  if (!res.ok) throw new Error(`读取 AI 热点失败（${res.status}）`);
  return (await res.json()) as AiHotResult;
}
