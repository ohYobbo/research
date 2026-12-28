import { after } from "next/server";

import { queryHotTopics } from "@/lib/hot/query";
import { isHotPlatform, type HotPlatform } from "@/lib/hot/types";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const DEFAULT_TOP_N = 20;
const MAX_TOP_N = 50;

/**
 * GET /api/hot —— 热榜抽屉的数据源。
 *
 * 读路径走 anon + RLS 客户端（`hot_snapshots` 的 select 策略限定 authenticated），
 * **不用 service-role**：service-role 只在写快照时用，读一律让 RLS 继续生效。
 *
 * 抓取是惰性的：库里有数据就直接回，过期则先回旧的再后台补（交给 `after`）。
 * 库里一条都没有时才同步抓一次，受 `HOT_SYNC_FETCH_BUDGET_MS` 总预算约束。
 */
export async function GET(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return new Response(JSON.stringify({ error: "未登录" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }

  const url = new URL(req.url);
  const platforms = url.searchParams
    .getAll("platform")
    .filter((p): p is HotPlatform => isHotPlatform(p));
  const rawTopN = Number(url.searchParams.get("topN"));
  const topN =
    Number.isFinite(rawTopN) && rawTopN > 0
      ? Math.min(Math.floor(rawTopN), MAX_TOP_N)
      : DEFAULT_TOP_N;

  const result = await queryHotTopics(
    { topN, ...(platforms.length > 0 ? { platforms } : {}) },
    {
      // 把 rpc 适配成 Promise<{data,error}>（真实 client 的 rpc 返回 builder）
      reader: {
        rpc: async (fn, args) => {
          const { data, error } = await supabase.rpc(fn, args);
          return { data, error };
        },
      },
      signal: req.signal,
      allowSyncFetch: true,
      // 后台补抓必须交给 after：这个响应是即时返回的，浮空 promise 会随请求上下文一起被回收
      scheduleBackground: (task) => {
        try {
          after(task);
        } catch {
          void task;
        }
      },
    },
  );

  return new Response(JSON.stringify(result), {
    status: 200,
    headers: {
      "content-type": "application/json",
      // 榜单按天滚动，且已有 stale-while-revalidate 在服务端做了；
      // 浏览器侧不缓存，避免用户看到比库里更旧的数据
      "cache-control": "no-store",
    },
  });
}
