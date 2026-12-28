import type { DocumentStatus, DocumentSummary } from "./types";
import type { SourceType } from "./accept";

/** GET /api/documents 返回的行（后端 snake_case）。 */
interface DocumentRow {
  id: string;
  title: string;
  status: DocumentStatus;
  chunk_count?: number;
  source_type?: SourceType;
}

function toSummary(r: DocumentRow): DocumentSummary {
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    chunkCount: r.chunk_count ?? 0,
    sourceType: r.source_type,
  };
}

/**
 * 列出文档（按时间倒序，后端 RLS 限定本人）。
 * 不传 conversationId：全局文档库（顶栏面板）。传：该会话的附件。
 */
export async function listDocuments(opts?: {
  conversationId?: string;
}): Promise<DocumentSummary[]> {
  const url = opts?.conversationId
    ? `/api/documents?conversationId=${encodeURIComponent(opts.conversationId)}`
    : "/api/documents";
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`读取文档列表失败（${res.status}）`);
  const body = (await res.json()) as { documents?: DocumentRow[] };
  return (body.documents ?? []).map(toSummary);
}

/**
 * 上传一篇文档（multipart，file 字段）。后端完成存储 + 切块 + 嵌入后返回 ready 记录。
 * 传 conversationId：作为该会话的附件；不传：进全局文档库。
 */
export async function uploadDocument(
  file: File,
  opts?: { conversationId?: string },
): Promise<DocumentSummary> {
  const form = new FormData();
  form.append("file", file);
  if (opts?.conversationId) form.append("conversationId", opts.conversationId);
  const res = await fetch("/api/documents", { method: "POST", body: form });
  const body = (await res.json().catch(() => null)) as {
    id?: string;
    title?: string;
    status?: DocumentStatus;
    chunkCount?: number;
    error?: string;
  } | null;
  if (!res.ok) throw new Error(body?.error || `上传失败（${res.status}）`);
  return {
    id: body?.id ?? "",
    title: body?.title ?? file.name,
    status: body?.status ?? "ready",
    chunkCount: body?.chunkCount ?? 0,
  };
}

/** 删除一篇文档（连带其切片与原文件，后端级联）。 */
export async function deleteDocument(id: string): Promise<void> {
  const res = await fetch(`/api/documents/${id}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`删除失败（${res.status}）`);
}

/**
 * 改文档归属：conversationId 为字符串=绑定到会话（附件首轮落库绑定）；
 * 为 null=升格进全局文档库（附件「存入库」）。
 */
export async function bindDocument(
  id: string,
  conversationId: string | null,
): Promise<void> {
  const res = await fetch(`/api/documents/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ conversationId }),
  });
  if (!res.ok) throw new Error(`更新失败（${res.status}）`);
}
