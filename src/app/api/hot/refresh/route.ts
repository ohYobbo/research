import { timingSafeEqual } from "node:crypto";

import {
  createFirestoreHotReader,
  loadHotSnapshots,
} from "@/lib/hot/snapshots";

export const dynamic = "force-dynamic";

function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/**
 * POST /api/hot/refresh —— 热榜抓取的定时兜底入口（可由 Cloud Scheduler 触发）。
 */
export async function POST(req: Request) {
  const expected = process.env.HOT_REFRESH_TOKEN?.trim();
  if (!expected) return json({ error: "未启用" }, 404);

  const header = req.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!provided || !tokenMatches(provided, expected)) {
    return json({ error: "未授权" }, 401);
  }

  const result = await loadHotSnapshots({
    reader: createFirestoreHotReader(),
    allowSyncFetch: true,
  });
  await result.pendingRefresh;

  return json(
    {
      today: result.today,
      platforms: result.snapshots.map((s) => ({
        platform: s.platform,
        capturedDate: s.capturedDate,
        itemCount: s.items.length,
      })),
      outdated: result.outdatedPlatforms,
    },
    200,
  );
}
