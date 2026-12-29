import { randomUUID } from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { isUuid } from "@/lib/api/uuid";
import { sweepOrphanAttachments } from "@/lib/documents/orphans";
import { extractMdPath, originalPath } from "@/lib/documents/storage";
import {
  ExtractError,
  extractDocument,
  findExtractor,
  MIME_BY_FORMAT,
  UNSUPPORTED_TYPE_MESSAGE,
  type SourceType,
} from "@/lib/documents/extract";
import { getAdminDb, getServerUser } from "@/lib/firebase/admin";
import { estimateTokens } from "@/lib/rag/chunk";
import { isEmbeddingEnabled } from "@/lib/rag/embed";
import { ingestDocument, type ChunkRow } from "@/lib/rag/ingest";
import { deleteObjects, uploadObject } from "@/lib/storage/gcs";

export const dynamic = "force-dynamic";

const DEFAULT_MAX_TEXT_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_BINARY_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_DOCS_PER_USER = 50;
const DEFAULT_FULLTEXT_MAX_TOKENS = 6000;
const FIRESTORE_IN_LIMIT = 30;
const FIRESTORE_BATCH_LIMIT = 450;

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}
function maxTextBytes(): number {
  return envInt("RAG_MAX_DOC_BYTES", DEFAULT_MAX_TEXT_BYTES);
}
function maxBinaryBytes(): number {
  return envInt("RAG_MAX_BINARY_BYTES", DEFAULT_MAX_BINARY_BYTES);
}
function maxDocsPerUser(): number {
  return envInt("RAG_MAX_DOCS_PER_USER", DEFAULT_MAX_DOCS_PER_USER);
}
function fulltextMaxTokens(): number {
  return envInt("RAG_FULLTEXT_MAX_TOKENS", DEFAULT_FULLTEXT_MAX_TOKENS);
}

function maxBytesForName(name: string): number {
  const l = name.toLowerCase();
  return l.endsWith(".txt") || l.endsWith(".md") || l.endsWith(".csv")
    ? maxTextBytes()
    : maxBinaryBytes();
}
function absoluteMaxBytes(): number {
  return Math.max(maxTextBytes(), maxBinaryBytes());
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

interface ParsedUpload {
  title: string;
  originalBuffer: Buffer;
  markdown: string;
  format: SourceType;
  warnings: string[];
  conversationId?: string;
}

function asConversationId(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

async function parseUpload(req: Request): Promise<ParsedUpload | { error: string }> {
  const ct = req.headers.get("content-type") || "";
  if (ct.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    if (!file || typeof file === "string") return { error: "缺少上传文件 file" };
    const name = file.name || "未命名";
    if (!findExtractor(name)) {
      return { error: UNSUPPORTED_TYPE_MESSAGE };
    }
    const originalBuffer = Buffer.from(await file.arrayBuffer());
    if (originalBuffer.byteLength > maxBytesForName(name)) {
      return { error: `文档超过大小上限（${maxBytesForName(name)} 字节）` };
    }
    let markdown: string;
    let format: SourceType;
    let warnings: string[];
    try {
      const r = await extractDocument(name, originalBuffer);
      markdown = r.text;
      format = r.format;
      warnings = r.warnings;
    } catch (e) {
      if (e instanceof ExtractError) return { error: e.message };
      console.error("文档解析失败", e);
      return { error: "文档解析失败，请稍后重试" };
    }
    const formTitle = form.get("title");
    const title =
      (typeof formTitle === "string" ? formTitle.trim() : "") ||
      name.replace(/\.[^.]+$/, "");
    return {
      title,
      originalBuffer,
      markdown,
      format,
      warnings,
      conversationId: asConversationId(form.get("conversationId")),
    };
  }

  let body:
    | { title?: unknown; text?: unknown; sourceType?: unknown; conversationId?: unknown }
    | null;
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return { error: "请求体不是合法 JSON" };
  }
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  if (!title) return { error: "title 必填" };
  const text = typeof body?.text === "string" ? body.text : "";
  if (!text.trim()) return { error: "文档内容为空" };
  const format: SourceType = body?.sourceType === "md" ? "md" : "txt";
  const originalBuffer = Buffer.from(text, "utf8");
  if (originalBuffer.byteLength > maxTextBytes()) {
    return { error: `文档超过大小上限（${maxTextBytes()} 字节）` };
  }
  return {
    title,
    originalBuffer,
    markdown: text,
    format,
    warnings: [],
    conversationId: asConversationId(body?.conversationId),
  };
}

function vectorToArray(value: unknown): number[] | null {
  if (Array.isArray(value) && value.length > 0) return value as number[];
  if (
    value &&
    typeof value === "object" &&
    "toArray" in value &&
    typeof (value as { toArray?: () => unknown }).toArray === "function"
  ) {
    const arr = (value as { toArray: () => unknown }).toArray();
    return Array.isArray(arr) && arr.length > 0 ? (arr as number[]) : null;
  }
  return null;
}

export async function POST(req: Request) {
  const user = await getServerUser();
  if (!user) return json({ error: "未登录" }, 401);

  const contentLength = Number(req.headers.get("content-length"));
  if (
    Number.isFinite(contentLength) &&
    contentLength > absoluteMaxBytes() + 64 * 1024
  ) {
    return json({ error: `文档超过大小上限（${absoluteMaxBytes()} 字节）` }, 413);
  }

  const parsed = await parseUpload(req);
  if ("error" in parsed) return json({ error: parsed.error }, 400);
  const { title, originalBuffer, markdown, format, conversationId } = parsed;
  if (conversationId && !isUuid(conversationId)) {
    return json({ error: "conversationId 不是合法 UUID" }, 400);
  }
  if (!markdown.trim()) return json({ error: "文档内容为空" }, 400);

  const isLibraryUpload = !conversationId;
  if (isLibraryUpload && !isEmbeddingEnabled()) {
    return json(
      {
        error:
          "文档库需要配置嵌入服务（EMBEDDING_API_KEY）；或改用对话内「+」以附件方式上传",
      },
      400,
    );
  }

  const db = getAdminDb();

  // 配额：每用户文档数上限
  let inUse: number;
  try {
    const countSnap = await db
      .collection("documents")
      .where("userId", "==", user.id)
      .count()
      .get();
    inUse = countSnap.data().count;
  } catch (e) {
    console.error("读取文档配额失败", e);
    return json({ error: "读取配额失败，请稍后重试" }, 500);
  }

  if (inUse >= maxDocsPerUser()) {
    const swept = await sweepOrphanAttachments(db, user.id);
    if (swept > 0) {
      const recountSnap = await db
        .collection("documents")
        .where("userId", "==", user.id)
        .count()
        .get();
      inUse = recountSnap.data().count;
    }
  }
  if (inUse >= maxDocsPerUser()) {
    return json({ error: `文档数已达上限（${maxDocsPerUser()}）` }, 400);
  }

  const documentId = randomUUID();
  const storagePath = originalPath(user.id, documentId, format);
  const extractPath = extractMdPath(user.id, documentId);

  // 1. 原文件入 GCS
  try {
    await uploadObject(storagePath, originalBuffer, MIME_BY_FORMAT[format]);
  } catch (e) {
    console.error("原文件上传失败", e);
    return json({ error: "原文件上传失败，请稍后重试" }, 500);
  }

  // 2. 派生 markdown 入 GCS
  try {
    await uploadObject(
      extractPath,
      Buffer.from(markdown, "utf8"),
      "text/markdown; charset=utf-8",
    );
  } catch (e) {
    console.error("派生文本上传失败", e);
    await deleteObjects([storagePath]);
    return json({ error: "文档处理失败，请稍后重试" }, 500);
  }

  // 3. documents 文档记录（processing）
  const byteSize = originalBuffer.byteLength;
  const createdAt = new Date().toISOString();
  const docRef = db.collection("documents").doc(documentId);
  try {
    await docRef.set({
      userId: user.id,
      title,
      sourceType: format,
      storagePath,
      status: "processing",
      chunkCount: 0,
      byteSize,
      error: null,
      conversationId: conversationId ?? null,
      isGlobal: isLibraryUpload,
      createdAt,
    });
  } catch (e) {
    console.error("创建文档记录失败", e);
    await deleteObjects([storagePath, extractPath]);
    return json({ error: "创建文档记录失败，请稍后重试" }, 500);
  }

  // 4. 分流：文档库一律入 RAG；会话附件小文档走全文投喂
  const shouldIngest =
    isEmbeddingEnabled() &&
    (isLibraryUpload || estimateTokens(markdown) > fulltextMaxTokens());
  if (!shouldIngest) {
    await docRef.update({ status: "ready", chunkCount: 0 });
    return json({ id: documentId, title, status: "ready", chunkCount: 0, format });
  }

  // 5. 切块 + 嵌入 + 批量写 Firestore document_chunks
  try {
    const { chunkCount } = await ingestDocument({
      userId: user.id,
      documentId,
      text: markdown,
      insertChunks: async (rows: ChunkRow[]) => {
        try {
          const chunksCol = db.collection("document_chunks");
          const now = new Date().toISOString();
          for (let i = 0; i < rows.length; i += FIRESTORE_BATCH_LIMIT) {
            const slice = rows.slice(i, i + FIRESTORE_BATCH_LIMIT);
            const batch = db.batch();
            for (const row of slice) {
              const ref = chunksCol.doc(randomUUID());
              batch.set(ref, {
                documentId: row.document_id,
                documentTitle: title,
                userId: row.user_id,
                isGlobal: isLibraryUpload,
                seq: row.seq,
                content: row.content,
                embedding: FieldValue.vector(row.embedding),
                tokenCount: row.token_count,
                metadata: row.metadata,
                contentHash: row.content_hash,
                createdAt: now,
              });
            }
            await batch.commit();
          }
          return { error: null };
        } catch (err) {
          return {
            error: {
              message: err instanceof Error ? err.message : String(err),
            },
          };
        }
      },
      lookupEmbeddings: async (hashes: string[]) => {
        const map = new Map<string, number[]>();
        for (let i = 0; i < hashes.length; i += FIRESTORE_IN_LIMIT) {
          const batch = hashes.slice(i, i + FIRESTORE_IN_LIMIT);
          try {
            const snap = await db
              .collection("document_chunks")
              .where("userId", "==", user.id)
              .where("contentHash", "in", batch)
              .select("contentHash", "embedding")
              .get();
            for (const doc of snap.docs) {
              const data = doc.data();
              const h = typeof data.contentHash === "string" ? data.contentHash : null;
              if (!h || map.has(h)) continue;
              const vec = vectorToArray(data.embedding);
              if (vec) map.set(h, vec);
            }
          } catch {
            break;
          }
        }
        return map;
      },
    });
    await docRef.update({ status: "ready", chunkCount });
    return json({ id: documentId, title, status: "ready", chunkCount, format });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "文档处理失败";
    await docRef.update({ status: "error", error: msg });
    return json({ id: documentId, title, status: "error", error: msg }, 500);
  }
}

/**
 * 列出当前用户的文档（按创建时间倒序）。返回契约保持 snake_case 以兼容现有前端。
 */
export async function GET(req: Request) {
  const user = await getServerUser();
  if (!user) return json({ error: "未登录" }, 401);

  const conversationId = new URL(req.url).searchParams.get("conversationId");
  if (conversationId && !isUuid(conversationId)) {
    return json({ error: "conversationId 不是合法 UUID" }, 400);
  }

  const db = getAdminDb();
  if (!conversationId) await sweepOrphanAttachments(db, user.id);

  try {
    const docsCol = db.collection("documents");
    const snap = conversationId
      ? await docsCol
          .where("userId", "==", user.id)
          .where("conversationId", "==", conversationId)
          .get()
      : await docsCol
          .where("userId", "==", user.id)
          .where("isGlobal", "==", true)
          .orderBy("createdAt", "desc")
          .get();

    const documents = snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          title: String(data.title ?? ""),
          source_type: String(data.sourceType ?? "txt"),
          status: String(data.status ?? "ready"),
          chunk_count: Number(data.chunkCount ?? 0),
          byte_size: Number(data.byteSize ?? 0),
          created_at: String(data.createdAt ?? ""),
        };
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    return json({ documents });
  } catch (e) {
    console.error("读取文档列表失败", e);
    return json({ error: "读取文档列表失败，请稍后重试" }, 500);
  }
}
