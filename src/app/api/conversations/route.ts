import { randomUUID } from "node:crypto";
import { asChatMessages } from "@/lib/ai/messages";
import { isUuid } from "@/lib/api/uuid";
import { getAdminDb, getServerUser } from "@/lib/firebase/admin";

export const dynamic = "force-dynamic";

const COLLECTION = "conversations";
const TURN_SIZE = 2;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/**
 * GET /api/conversations?limit=30&before=<iso>
 * 按 updatedAt 倒序分页列出当前用户的会话。
 */
export async function GET(req: Request) {
  const user = await getServerUser();
  if (!user) return json({ error: "未登录" }, 401);

  const url = new URL(req.url);
  const rawLimit = Number(url.searchParams.get("limit"));
  const limit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(Math.floor(rawLimit), 100)
      : 30;
  const before = url.searchParams.get("before")?.trim() || null;

  try {
    const db = getAdminDb();
    let query = db
      .collection(COLLECTION)
      .where("userId", "==", user.id)
      .orderBy("updatedAt", "desc")
      .limit(limit + 1);
    if (before) {
      query = query.where("updatedAt", "<", before);
    }
    const snap = await query.get();
    const docs = snap.docs;
    const hasMore = docs.length > limit;
    const items = docs.slice(0, limit).map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: typeof data.title === "string" ? data.title : "",
        updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "",
      };
    });
    return json({ items, hasMore });
  } catch (e) {
    console.error("读取会话列表失败", e);
    return json({ error: "读取会话列表失败，请稍后重试" }, 500);
  }
}

/**
 * POST /api/conversations
 * 创建或更新会话（Firestore 事务内做乐观锁冲突合并，防止双标签页并发覆盖）。
 */
export async function POST(req: Request) {
  const user = await getServerUser();
  if (!user) return json({ error: "未登录" }, 401);

  let body: {
    conversationId?: unknown;
    title?: unknown;
    messages?: unknown;
    isNew?: unknown;
    baseUpdatedAt?: unknown;
  } | null;
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return json({ error: "请求体不是合法 JSON" }, 400);
  }

  const conversationId =
    typeof body?.conversationId === "string" && body.conversationId.trim()
      ? body.conversationId.trim()
      : null;
  if (conversationId && !isUuid(conversationId)) {
    return json({ error: "conversationId 不是合法 UUID" }, 400);
  }
  const title = typeof body?.title === "string" ? body.title.slice(0, 200) : "";
  const incomingMessages = asChatMessages(body?.messages);
  const isNew =
    typeof body?.isNew === "boolean" ? body.isNew : conversationId === null;
  const baseUpdatedAt =
    typeof body?.baseUpdatedAt === "string" ? body.baseUpdatedAt : undefined;

  const db = getAdminDb();

  if (!isNew && conversationId) {
    const ref = db.collection(COLLECTION).doc(conversationId);
    try {
      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new Error("NOT_FOUND");
        }
        const data = snap.data()!;
        if (data.userId !== user.id) {
          throw new Error("NOT_FOUND");
        }

        let messages = incomingMessages;
        const currentUpdatedAt =
          typeof data.updatedAt === "string" ? data.updatedAt : "";
        if (!baseUpdatedAt || currentUpdatedAt !== baseUpdatedAt) {
          const latest = asChatMessages(data.messages);
          if (latest.length > messages.length - TURN_SIZE) {
            const ourTurn = messages.slice(-TURN_SIZE);
            const sameTurn =
              JSON.stringify(latest.slice(-TURN_SIZE)) ===
              JSON.stringify(ourTurn);
            messages = sameTurn ? latest : [...latest, ...ourTurn];
          }
        }

        const now = new Date().toISOString();
        tx.update(ref, { messages, updatedAt: now });
        return { id: conversationId, updatedAt: now, messages };
      });
      return json(result);
    } catch (e) {
      if (e instanceof Error && e.message === "NOT_FOUND") {
        return json({ error: "会话已被删除，本轮未能保存" }, 404);
      }
      console.error("保存会话失败", e);
      return json({ error: "保存会话失败，请稍后重试" }, 500);
    }
  }

  // 新建会话
  const id = conversationId ?? randomUUID();
  const now = new Date().toISOString();
  try {
    await db.collection(COLLECTION).doc(id).set({
      userId: user.id,
      title,
      messages: incomingMessages,
      createdAt: now,
      updatedAt: now,
    });
    return json({ id, updatedAt: now, messages: incomingMessages });
  } catch (e) {
    console.error("创建会话失败", e);
    return json({ error: "创建会话失败，请稍后重试" }, 500);
  }
}
