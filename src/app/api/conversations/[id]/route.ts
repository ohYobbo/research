import { asChatMessages } from "@/lib/ai/messages";
import { isUuid } from "@/lib/api/uuid";
import { deleteDocumentChunks } from "@/lib/documents/store";
import { extractMdPath } from "@/lib/documents/storage";
import { getAdminDb, getServerUser } from "@/lib/firebase/admin";
import { deleteObjects } from "@/lib/storage/gcs";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/** GET /api/conversations/[id] —— 获取单条会话详情（仅 owner 可读） */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return json({ error: "会话 id 不是合法 UUID" }, 400);
  const user = await getServerUser();
  if (!user) return json({ error: "未登录" }, 401);

  try {
    const db = getAdminDb();
    const snap = await db.collection("conversations").doc(id).get();
    if (!snap.exists) return json({ error: "会话不存在" }, 404);
    const data = snap.data()!;
    if (data.userId !== user.id) return json({ error: "会话不存在" }, 404);

    return json({
      id: snap.id,
      title: typeof data.title === "string" ? data.title : "",
      messages: asChatMessages(data.messages),
      createdAt: typeof data.createdAt === "string" ? data.createdAt : "",
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "",
    });
  } catch (e) {
    console.error("读取会话失败", e);
    return json({ error: "读取会话失败，请稍后重试" }, 500);
  }
}

/** PATCH /api/conversations/[id] —— 重命名会话（只改 title，不动 updatedAt） */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return json({ error: "会话 id 不是合法 UUID" }, 400);
  const user = await getServerUser();
  if (!user) return json({ error: "未登录" }, 401);

  let body: { title?: unknown } | null;
  try {
    body = (await req.json()) as { title?: unknown };
  } catch {
    return json({ error: "请求体不是合法 JSON" }, 400);
  }
  const title = typeof body?.title === "string" ? body.title.trim().slice(0, 200) : "";
  if (!title) return json({ error: "标题不能为空" }, 400);

  try {
    const db = getAdminDb();
    const ref = db.collection("conversations").doc(id);
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.userId !== user.id) {
      return json({ error: "会话不存在" }, 404);
    }
    await ref.update({ title });
    return json({ ok: true });
  } catch (e) {
    console.error("重命名会话失败", e);
    return json({ error: "重命名失败，请稍后重试" }, 500);
  }
}

/**
 * DELETE /api/conversations/[id]
 * 删除会话，并连带清理它的会话附件（文档记录 + document_chunks 向量 + GCS 原文件与派生 md）。
 * 已升格为全局文档库的文档（conversationId === null）不受影响。
 */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return json({ error: "会话 id 不是合法 UUID" }, 400);
  const user = await getServerUser();
  if (!user) return json({ error: "未登录" }, 401);

  const db = getAdminDb();
  const convRef = db.collection("conversations").doc(id);
  const convSnap = await convRef.get();
  if (!convSnap.exists || convSnap.data()?.userId !== user.id) {
    return json({ error: "会话不存在" }, 404);
  }

  let docsSnap;
  try {
    docsSnap = await db
      .collection("documents")
      .where("userId", "==", user.id)
      .where("conversationId", "==", id)
      .get();
  } catch (e) {
    console.error("读取会话附件失败", e);
    return json({ error: "读取会话附件失败，请稍后重试" }, 500);
  }

  if (!docsSnap.empty) {
    const docIds = docsSnap.docs.map((d) => d.id);
    try {
      await deleteDocumentChunks(db, user.id, docIds);
      const batch = db.batch();
      for (const doc of docsSnap.docs) {
        batch.delete(doc.ref);
      }
      await batch.commit();
    } catch (e) {
      console.error("删除会话附件失败", e);
      return json({ error: "删除会话附件失败，请稍后重试" }, 500);
    }

    const paths: string[] = [];
    for (const doc of docsSnap.docs) {
      const storagePath = doc.data().storagePath as string | null | undefined;
      if (storagePath && storagePath.startsWith(`${user.id}/`)) {
        paths.push(storagePath);
      }
      paths.push(extractMdPath(user.id, doc.id));
    }
    if (paths.length > 0) {
      await deleteObjects(paths);
    }
  }

  try {
    await convRef.delete();
  } catch (e) {
    console.error("删除会话失败", e);
    return json({ error: "删除会话失败，请稍后重试" }, 500);
  }
  return json({ ok: true });
}
