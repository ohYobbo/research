import type { Firestore } from "firebase-admin/firestore";
import { deleteObjects } from "@/lib/storage/gcs";
import { extractMdPath } from "./storage";
import { deleteDocumentChunks } from "./store";

/** 只清理超过该年龄的候选：保护正在编辑中的草稿附件（上传了还没发送第一问） */
const ORPHAN_MIN_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * 清理当前用户的「孤儿会话附件」：conversationId 指向的会话已不存在——
 * 典型来源是输入框附件预生成的草稿会话 id 从未发送成会话。
 *
 * 连带清理：删 document_chunks 向量 + documents 文档，best-effort 删 GCS 文件。
 * 全程 best-effort：任何一步失败都返回已清数（0），不打断调用方主流程。
 */
export async function sweepOrphanAttachments(
  db: Firestore,
  userId: string,
): Promise<number> {
  try {
    const cutoff = new Date(Date.now() - ORPHAN_MIN_AGE_MS).toISOString();
    const snap = await db
      .collection("documents")
      .where("userId", "==", userId)
      .where("isGlobal", "==", false)
      .where("createdAt", "<", cutoff)
      .get();
    if (snap.empty) return 0;

    const candidates = snap.docs.filter(
      (d) => typeof d.data().conversationId === "string" && d.data().conversationId,
    );
    if (candidates.length === 0) return 0;

    const convIds = [
      ...new Set(candidates.map((d) => d.data().conversationId as string)),
    ];
    const convRefs = convIds.map((cid) => db.collection("conversations").doc(cid));
    const convSnaps = await db.getAll(...convRefs);
    const alive = new Set(
      convSnaps
        .filter((s) => s.exists && s.data()?.userId === userId)
        .map((s) => s.id),
    );

    const orphans = candidates.filter(
      (d) => !alive.has(d.data().conversationId as string),
    );
    if (orphans.length === 0) return 0;

    const docIds = orphans.map((d) => d.id);
    await deleteDocumentChunks(db, userId, docIds);

    const batch = db.batch();
    for (const doc of orphans) {
      batch.delete(doc.ref);
    }
    await batch.commit();

    const paths: string[] = [];
    for (const doc of orphans) {
      const storagePath = doc.data().storagePath as string | null | undefined;
      if (storagePath && storagePath.startsWith(`${userId}/`)) {
        paths.push(storagePath);
      }
      paths.push(extractMdPath(userId, doc.id));
    }
    if (paths.length > 0) {
      await deleteObjects(paths);
    }
    return docIds.length;
  } catch (e) {
    console.error("清理孤儿附件失败", e);
    return 0;
  }
}
