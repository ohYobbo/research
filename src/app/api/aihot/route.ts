import { fetchAiHot } from "@/lib/aihot/server";
import { isAiHotView } from "@/lib/aihot/types";
import { getServerUser } from "@/lib/firebase/admin";

export const dynamic = "force-dynamic";

function json(body: unknown, status: number) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

export async function GET(req: Request) {
  const user = await getServerUser();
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
