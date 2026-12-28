import { fetchAiHot } from "@/lib/aihot/server";
import { isAiHotView } from "@/lib/aihot/types";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      // 时效数据，浏览器侧不缓存；对上游的缓存窗口在 server.ts 里按 s-maxage 对齐
      "cache-control": "no-store",
    },
  });
}

/**
 * GET /api/aihot?view=hot|latest|<category> —— AI 热点抽屉的数据源。
 *
 * 是个 BFF 而不是让前端直连上游，为三件事：
 * 1. **要求登录**。上游是匿名开放的，直连等于把我们的站点变成它的公开代理。
 * 2. 规避跨域，且把两个上游端点（hot-topics / items）收口成一个前端契约。
 * 3. 上游字段在服务端就收敛成领域类型——外部 UGC 不整份透传到浏览器。
 *
 * 上游任何异常都兜成 502：它是锦上添花的入口，面板显示错误态即可，不影响主流程。
 */
export async function GET(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "未登录" }, 401);

  const raw = new URL(req.url).searchParams.get("view") ?? "hot";
  if (!isAiHotView(raw)) return json({ error: "未知的视图" }, 400);

  try {
    const result = await fetchAiHot(raw, { signal: req.signal });
    return json(result, 200);
  } catch {
    return json({ error: "AI 热点数据源暂时不可用" }, 502);
  }
}
