import { isUuid } from "@/lib/api/uuid";
import { getAdminDb, getServerUser } from "@/lib/firebase/admin";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** DELETE /api/shares/[id] —— 撤销分享（仅 owner 可删） */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return json({ error: "分享 id 不是合法 UUID" }, 400);
  const user = await getServerUser();
  if (!user) return json({ error: "未登录" }, 401);

  try {
    const ref = getAdminDb().collection("shared_turns").doc(id);
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.userId !== user.id) {
      return json({ ok: true });
    }
    await ref.delete();
    return json({ ok: true });
  } catch (e) {
    console.error("删除分享失败", e);
    return json({ error: "撤销分享失败，请稍后重试" }, 500);
  }
}
