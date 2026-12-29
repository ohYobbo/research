import { after } from "next/server";

import { getServerUser } from "@/lib/firebase/admin";
import { queryHotTopics } from "@/lib/hot/query";
import { createFirestoreHotReader } from "@/lib/hot/snapshots";
import { isHotPlatform, type HotPlatform } from "@/lib/hot/types";

export const dynamic = "force-dynamic";

const DEFAULT_TOP_N = 20;
const MAX_TOP_N = 50;

/**
 * GET /api/hot —— 热榜抽屉的数据源。
 */
export async function GET(req: Request) {
  const user = await getServerUser();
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
      reader: createFirestoreHotReader(),
      signal: req.signal,
      allowSyncFetch: true,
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
      "cache-control": "no-store",
    },
  });
}
