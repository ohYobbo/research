import { randomUUID } from "node:crypto";
import { asChatMessages } from "@/lib/ai/messages";
import { getAdminDb, getServerUser } from "@/lib/firebase/admin";

export const dynamic = "force-dynamic";

const COLLECTION = "shared_turns";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** GET /api/shares —— 列出当前用户创建的全部分享快照（倒序） */
export async function GET() {
  const user = await getServerUser();
  if (!user) return json({ error: "未登录" }, 401);

  try {
    const db = getAdminDb();
    const snap = await db
      .collection(COLLECTION)
      .where("userId", "==", user.id)
      .orderBy("createdAt", "desc")
      .get();

    const items = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: typeof data.title === "string" ? data.title : "",
        createdAt: typeof data.createdAt === "string" ? data.createdAt : "",
      };
    });
    return json({ items });
  } catch (e) {
    console.error("读取分享列表失败", e);
    return json({ error: "读取分享列表失败，请稍后重试" }, 500);
  }
}

/** POST /api/shares —— 创建单轮分享快照 */
export async function POST(req: Request) {
  const user = await getServerUser();
  if (!user) return json({ error: "未登录" }, 401);

  let body: { title?: unknown; messages?: unknown } | null;
  try {
    body = (await req.json()) as { title?: unknown; messages?: unknown };
  } catch {
    return json({ error: "请求体不是合法 JSON" }, 400);
  }

  const title = typeof body?.title === "string" ? body.title.slice(0, 200) : "";
  const messages = asChatMessages(body?.messages);
  if (messages.length === 0) {
    return json({ error: "分享内容不能为空" }, 400);
  }

  const id = randomUUID();
  const createdAt = new Date().toISOString();
  try {
    await getAdminDb().collection(COLLECTION).doc(id).set({
      userId: user.id,
      title,
      messages,
      createdAt,
    });
    return json({ id });
  } catch (e) {
    console.error("创建分享失败", e);
    return json({ error: "创建分享失败，请稍后重试" }, 500);
  }
}
