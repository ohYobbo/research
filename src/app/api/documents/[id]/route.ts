import { isUuid } from "@/lib/api/uuid";
import { extractMdPath } from "@/lib/documents/storage";
import {
  deleteDocumentChunks,
  updateDocumentChunksScope,
} from "@/lib/documents/store";
import { getAdminDb, getServerUser } from "@/lib/firebase/admin";
import { deleteObjects } from "@/lib/storage/gcs";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

/**
 * 改文档归属：设置 conversationId，并同步更新关联 document_chunks 的 isGlobal 标志。
 */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return json({ error: "文档 id 不是合法 UUID" }, 400);
  const user = await getServerUser();
  if (!user) return json({ error: "未登录" }, 401);

  let body: { conversationId?: unknown } | null;
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return json({ error: "请求体不是合法 JSON" }, 400);
  }
  const raw = body?.conversationId;
  if (raw !== null && typeof raw !== "string") {
    return json({ error: "conversationId 必须为字符串或 null" }, 400);
  }
  const conversationId =
    typeof raw === "string" && raw.trim() ? raw.trim() : null;
  if (conversationId && !isUuid(conversationId)) {
    return json({ error: "conversationId 不是合法 UUID" }, 400);
  }

  const db = getAdminDb();
  const docRef = db.collection("documents").doc(id);
  try {
    const snap = await docRef.get();
    if (!snap.exists || snap.data()?.userId !== user.id) {
      return json({ error: "文档不存在" }, 404);
    }
    const isGlobal = conversationId === null;
    await docRef.update({ conversationId, isGlobal });
    await updateDocumentChunksScope(db, user.id, id, isGlobal);
    return json({ ok: true });
  } catch (e) {
    console.error("更新文档归属失败", e);
    return json({ error: "更新失败，请稍后重试" }, 500);
  }
}

/**
 * 删除一篇文档：删 document_chunks 向量 + documents 记录，再 best-effort 清理 GCS 文件。
 */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return json({ error: "文档 id 不是合法 UUID" }, 400);
  const user = await getServerUser();
  if (!user) return json({ error: "未登录" }, 401);

  const db = getAdminDb();
  const docRef = db.collection("documents").doc(id);
  const snap = await docRef.get();
  if (!snap.exists || snap.data()?.userId !== user.id) {
    return json({ error: "文档不存在" }, 404);
  }
  const storagePath = snap.data()?.storagePath as string | null | undefined;

  try {
    await deleteDocumentChunks(db, user.id, [id]);
    await docRef.delete();
  } catch (e) {
    console.error("删除文档失败", e);
    return json({ error: "删除失败，请稍后重试" }, 500);
  }

  const paths = [extractMdPath(user.id, id)];
  if (storagePath && storagePath.startsWith(`${user.id}/`)) {
    paths.push(storagePath);
  }
  await deleteObjects(paths);
  return json({ ok: true });
}
