import type { Firestore } from "firebase-admin/firestore";

const BATCH_LIMIT = 450;

/**
 * 批量删除指定文档关联的全部 document_chunks（Firestore 无 SQL 外键级联，需应用层清理）。
 */
export async function deleteDocumentChunks(
  db: Firestore,
  userId: string,
  documentIds: readonly string[],
): Promise<void> {
  if (documentIds.length === 0) return;

  for (const docId of documentIds) {
    while (true) {
      const snap = await db
        .collection("document_chunks")
        .where("userId", "==", userId)
        .where("documentId", "==", docId)
        .limit(BATCH_LIMIT)
        .get();
      if (snap.empty) break;

      const batch = db.batch();
      for (const doc of snap.docs) {
        batch.delete(doc.ref);
      }
      await batch.commit();
      if (snap.size < BATCH_LIMIT) break;
    }
  }
}

/**
 * 同步更新某篇文档所有分块的 isGlobal 标志（当附件升格进全局文档库或绑定到会话时）。
 */
export async function updateDocumentChunksScope(
  db: Firestore,
  userId: string,
  documentId: string,
  isGlobal: boolean,
): Promise<void> {
  const snap = await db
    .collection("document_chunks")
    .where("userId", "==", userId)
    .where("documentId", "==", documentId)
    .get();
  if (snap.empty) return;

  for (let i = 0; i < snap.docs.length; i += BATCH_LIMIT) {
    const slice = snap.docs.slice(i, i + BATCH_LIMIT);
    const batch = db.batch();
    for (const doc of slice) {
      batch.update(doc.ref, { isGlobal });
    }
    await batch.commit();
  }
}
