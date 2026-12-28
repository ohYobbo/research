import { timingSafeEqual } from "node:crypto";

import { loadHotSnapshots } from "@/lib/hot/snapshots";
import { getServiceRoleClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * POST /api/hot/refresh —— 热榜抓取的**定时兜底**入口。
 *
 * 惰性抓取 + stale-while-revalidate 已经覆盖了「有人来访」的情况；这个端点覆盖
 * 「一整天没人来访」——否则第一个访客总会先看到旧数据。由外部调度每日打一次
 * （GitLab scheduled pipeline `curl`，或任何 cron），见 README。
 *
 * ## 为什么这里可以用 service-role 读
 *
 * 定时调用没有用户会话，而 `hot_snapshots` 的 select 策略限定 authenticated，
 * 走 anon 客户端读不到任何行、于是永远判定为空库。
 * 这是 `lib/supabase/admin.ts` 里「只写不代读」原则的**唯一例外**，成立条件是：
 * 这张表是全局共享的公共数据，**不含任何用户数据**，所以用 service-role 读它
 * 并没有绕过任何用户间隔离。任何涉及用户数据的读取仍然必须走 anon + RLS。
 *
 * ## 访问控制
 *
 * 必须配 `HOT_REFRESH_TOKEN` 并带 `Authorization: Bearer <token>`：
 * 这个端点会打上游付费接口，敞开就是给别人一个烧我们配额的按钮。
 * 未配置 token 时直接 404——不给出「这里有个功能但你没配」的提示。
 */

function tokenMatches(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  // timingSafeEqual 要求等长，长度不同直接判否（长度本身不是秘密）
  return a.length === b.length && timingSafeEqual(a, b);
}

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export async function POST(req: Request) {
  const expected = process.env.HOT_REFRESH_TOKEN?.trim();
  if (!expected) return json({ error: "未启用" }, 404);

  const header = req.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!provided || !tokenMatches(provided, expected)) {
    return json({ error: "未授权" }, 401);
  }

  const admin = getServiceRoleClient();
  if (!admin) {
    // 没有 service-role 就写不了库，抓了也白抓，如实说清而不是假装成功
    return json({ error: "未配置 SUPABASE_SERVICE_ROLE_KEY，无法写入快照" }, 503);
  }

  const result = await loadHotSnapshots({
    reader: {
      rpc: async (fn, args) => {
        const { data, error } = await admin.rpc(fn, args);
        return { data, error };
      },
    },
    allowSyncFetch: true,
  });
  // 定时任务没人等，把后台那半段也跑完再回，好让调度器看到真实结果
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
