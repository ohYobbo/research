import { randomUUID } from "node:crypto";
import { isUuid } from "@/lib/api/uuid";
import { sweepOrphanAttachments } from "@/lib/documents/orphans";
import {
  STORAGE_BUCKET,
  extractMdPath,
  originalPath,
} from "@/lib/documents/storage";
import {
  ExtractError,
  extractDocument,
  findExtractor,
  MIME_BY_FORMAT,
  UNSUPPORTED_TYPE_MESSAGE,
  type SourceType,
} from "@/lib/documents/extract";
import { estimateTokens } from "@/lib/rag/chunk";
import { isEmbeddingEnabled } from "@/lib/rag/embed";
import { ingestDocument, type ChunkRow } from "@/lib/rag/ingest";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const DEFAULT_MAX_TEXT_BYTES = 2 * 1024 * 1024; // 2MB（txt/md/csv 原文即文本）
const DEFAULT_MAX_BINARY_BYTES = 10 * 1024 * 1024; // 10MB（docx/xlsx/pptx/pdf 原文件）
const DEFAULT_MAX_DOCS_PER_USER = 50;
// 归一化文本 ≤ 此 token 数 → 走「全文投喂」（chat 直接读派生 md）；超出 → 切块入 RAG。
const DEFAULT_FULLTEXT_MAX_TOKENS = 6000;

/** env 正整数解析：非法/非正数回落默认值。 */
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

// 体积按类型分档：文本 2MB / 二进制 10MB。抽取前按扩展名即可判定档位。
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
    headers: { "content-type": "application/json" },
  });
}

interface ParsedUpload {
  title: string;
  /** 原文件字节（存对象存储原文；byte_size 也取自它） */
  originalBuffer: Buffer;
  /** 归一化 markdown（存派生 md、分流判定与 ingest 的唯一文本源） */
  markdown: string;
  format: SourceType;
  warnings: string[];
  /** 非空=作为该会话的附件；空=进全局文档库 */
  conversationId?: string;
}

function asConversationId(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** 解析上传：multipart（file 字段，走抽取器）与 JSON（{title,text} 纯文本）两种入参。 */
async function parseUpload(req: Request): Promise<ParsedUpload | { error: string }> {
  const ct = req.headers.get("content-type") || "";
  if (ct.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    // FormData 条目只可能是 string | File；不用 instanceof（跨 realm 会误判，如测试环境）
    if (!file || typeof file === "string") return { error: "缺少上传文件 file" };
    const name = file.name || "未命名";
    // 服务端类型白名单：与抽取器注册表一致（accept.ts 单一事实源）
    if (!findExtractor(name)) {
      return { error: UNSUPPORTED_TYPE_MESSAGE };
    }
    const originalBuffer = Buffer.from(await file.arrayBuffer());
    if (originalBuffer.byteLength > maxBytesForName(name)) {
      return { error: `文档超过大小上限（${maxBytesForName(name)} 字节）` };
    }
    // 抽取为归一化 markdown（含质量闸门：空/乱码/扫描件等抛 ExtractError）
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

  // JSON：{title, text, sourceType}（程序化上传纯文本/markdown）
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

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "未登录" }, 401);
  // RAG 解耦：不再因缺 EMBEDDING_API_KEY 拒绝上传。无嵌入时文档照常解析入库，
  // 走「全文投喂」路径（chat 侧读派生 md），仅跳过切块嵌入。

  // 预检 content-length：先拒超大请求，避免 formData()/json() 把大 body 整读进内存。
  // 用最大档（二进制）+ 64KB 余量粗筛；精确档位在 parseUpload 内按扩展名校验。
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
  // conversation_id 是 uuid 列：非法值直达 PG 会 22P02 报 500，先校验改 400
  if (conversationId && !isUuid(conversationId)) {
    return json({ error: "conversationId 不是合法 UUID" }, 400);
  }
  if (!markdown.trim()) return json({ error: "文档内容为空" }, 400);

  // 文档库上传（无会话归属）唯一的消费路径是 RAG 检索，必须能入库；无嵌入时它既进不了
  // 向量库、也不走全文投喂（那只覆盖会话附件），会「掉进缝里」检索不到，故直接拒绝。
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

  // 配额：每用户文档数上限（RLS 下 count 即本人文档数）
  const { count, error: countErr } = await supabase
    .from("documents")
    .select("id", { count: "exact", head: true });
  if (countErr) {
    console.error("读取文档配额失败", countErr);
    return json({ error: "读取配额失败，请稍后重试" }, 500);
  }
  let inUse = count ?? 0;
  if (inUse >= maxDocsPerUser()) {
    // 配额吃紧时先清孤儿附件，清出位子再复核一次
    const swept = await sweepOrphanAttachments(supabase);
    if (swept > 0) {
      const { count: recount } = await supabase
        .from("documents")
        .select("id", { count: "exact", head: true });
      inUse = recount ?? inUse;
    }
  }
  if (inUse >= maxDocsPerUser()) {
    return json({ error: `文档数已达上限（${maxDocsPerUser()}）` }, 400);
  }

  const documentId = randomUUID();
  const storagePath = originalPath(user.id, documentId, format);
  const extractPath = extractMdPath(user.id, documentId);

  // 1. 原文件入对象存储（二进制原样，按格式写正确 contentType）
  const { error: upErr } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(storagePath, originalBuffer, {
      contentType: MIME_BY_FORMAT[format],
      upsert: false,
    });
  if (upErr) {
    console.error("原文件上传失败", upErr);
    return json({ error: "原文件上传失败，请稍后重试" }, 500);
  }

  // 2. 派生 markdown 入存储（供 chat 全文投喂 + 将来重分块）
  const { error: mdErr } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(extractPath, Buffer.from(markdown, "utf8"), {
      contentType: "text/markdown; charset=utf-8",
      upsert: false,
    });
  if (mdErr) {
    console.error("派生文本上传失败", mdErr);
    await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);
    return json({ error: "文档处理失败，请稍后重试" }, 500);
  }

  // 3. documents 记录（processing）。byte_size = 原文件字节数
  const byteSize = originalBuffer.byteLength;
  const { error: insErr } = await supabase.from("documents").insert({
    id: documentId,
    user_id: user.id,
    title,
    source_type: format,
    storage_path: storagePath,
    status: "processing",
    byte_size: byteSize,
    conversation_id: conversationId ?? null,
  });
  if (insErr) {
    console.error("创建文档记录失败", insErr);
    // 补偿删除已上传的两份文件，避免「存储有对象、库无记录」的孤儿
    await supabase.storage.from(STORAGE_BUCKET).remove([storagePath, extractPath]);
    return json({ error: "创建文档记录失败，请稍后重试" }, 500);
  }

  // 4. 分流（按入口区分语义）：
  //    - 文档库（isLibraryUpload）：唯一消费路径是检索 → 有嵌入即一律入 RAG（大小无关）；
  //    - 会话附件：大文档入 RAG，小文档走全文投喂（chunk_count 记 0 作分流标志，chat 读派生 md）。
  const shouldIngest =
    isEmbeddingEnabled() &&
    (isLibraryUpload || estimateTokens(markdown) > fulltextMaxTokens());
  if (!shouldIngest) {
    await supabase
      .from("documents")
      .update({ status: "ready", chunk_count: 0 })
      .eq("id", documentId);
    return json({ id: documentId, title, status: "ready", chunkCount: 0, format });
  }

  // 5. 切块 + 嵌入 + 落库；成功置 ready，失败置 error
  try {
    const { chunkCount } = await ingestDocument({
      userId: user.id,
      documentId,
      text: markdown,
      insertChunks: async (rows: ChunkRow[]) => {
        const { error } = await supabase.from("document_chunks").insert(rows);
        return { error };
      },
      // 嵌入复用：按 content_hash 查本人已有分块的向量，重传同内容零嵌入费用。
      lookupEmbeddings: async (hashes: string[]) => {
        const map = new Map<string, number[]>();
        for (let i = 0; i < hashes.length; i += 100) {
          const batch = hashes.slice(i, i + 100);
          const { data, error } = await supabase
            .from("document_chunks")
            .select("content_hash, embedding")
            .eq("user_id", user.id)
            .in("content_hash", batch);
          if (error) break; // 查询失败按未命中降级（全量嵌入）
          for (const r of data ?? []) {
            const h = r.content_hash as string | null;
            if (!h || map.has(h)) continue;
            // pgvector 经 PostgREST 返回 "[0.1,...]" 字符串，需解析回数组
            const e = r.embedding as unknown;
            const vec =
              typeof e === "string" ? (JSON.parse(e) as number[]) : (e as number[]);
            if (Array.isArray(vec) && vec.length > 0) map.set(h, vec);
          }
        }
        return map;
      },
    });
    await supabase
      .from("documents")
      .update({ status: "ready", chunk_count: chunkCount })
      .eq("id", documentId);
    return json({ id: documentId, title, status: "ready", chunkCount, format });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "文档处理失败";
    await supabase
      .from("documents")
      .update({ status: "error", error: msg })
      .eq("id", documentId);
    return json({ id: documentId, title, status: "error", error: msg }, 500);
  }
}

/**
 * 列出当前用户的文档（按创建时间倒序）。RLS 限定本人。
 * 无 conversationId：仅全局文档库（conversation_id 为空，顶栏文档库面板用）。
 * 带 conversationId：该会话的附件（输入框「+」上传，重载会话时回填附件 chips 用）。
 */
export async function GET(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "未登录" }, 401);

  const conversationId = new URL(req.url).searchParams.get("conversationId");
  if (conversationId && !isUuid(conversationId)) {
    return json({ error: "conversationId 不是合法 UUID" }, 400);
  }

  // 打开文档库面板时顺带清理孤儿会话附件（best-effort，内部吞错不影响列表）。
  if (!conversationId) await sweepOrphanAttachments(supabase);

  let query = supabase
    .from("documents")
    .select("id, title, source_type, status, chunk_count, byte_size, created_at")
    .order("created_at", { ascending: false });
  query = conversationId
    ? query.eq("conversation_id", conversationId)
    : query.is("conversation_id", null);

  const { data, error } = await query;
  if (error) {
    console.error("读取文档列表失败", error);
    return json({ error: "读取文档列表失败，请稍后重试" }, 500);
  }
  return json({ documents: data ?? [] });
}
