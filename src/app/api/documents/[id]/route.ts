import { isUuid } from "@/lib/api/uuid";
import { STORAGE_BUCKET, extractMdPath } from "@/lib/documents/storage";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * 改文档归属：设置 conversation_id。
 * conversationId 为字符串 → 绑定到该会话（输入框附件首轮落库时的绑定）；
 * 为 null → 清空归属，升格进全局文档库（附件「存入库」）。RLS 限定本人。
 */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return json({ error: "文档 id 不是合法 UUID" }, 400);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "未登录" }, 401);

  let body: { conversationId?: unknown } | null;
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return json({ error: "请求体不是合法 JSON" }, 400);
  }
  // conversationId 必须显式提供：字符串（绑定）或 null（升格进库）
  const raw = body?.conversationId;
  if (raw !== null && typeof raw !== "string") {
    return json({ error: "conversationId 必须为字符串或 null" }, 400);
  }
  const conversationId = typeof raw === "string" && raw.trim() ? raw.trim() : null;
  if (conversationId && !isUuid(conversationId)) {
    return json({ error: "conversationId 不是合法 UUID" }, 400);
  }

  // select 回读命中行：RLS 会把「别人的 / 不存在的」id 静默过滤成 0 行，
  // 不核对就会对无效操作返回 ok:true，前端误以为绑定成功
  const { data: rows, error } = await supabase
    .from("documents")
    .update({ conversation_id: conversationId })
    .eq("id", id)
    .select("id");
  if (error) {
    console.error("更新文档归属失败", error);
    return json({ error: "更新失败，请稍后重试" }, 500);
  }
  if (!rows || rows.length === 0) return json({ error: "文档不存在" }, 404);
  return json({ ok: true });
}

/**
 * 删除一篇文档：删 documents 行（外键级联删其 document_chunks），再 best-effort 清理
 * 对象存储原文件。先删行（权威移除），存储清理失败不阻断（避免行已删却卡在存储）。
 */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return json({ error: "文档 id 不是合法 UUID" }, 400);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "未登录" }, 401);

  // 取 storage_path（同时借 RLS 校验归属：查不到即非本人或不存在）
  const { data: doc, error: selErr } = await supabase
    .from("documents")
    .select("storage_path")
    .eq("id", id)
    .single();
  if (selErr || !doc) return json({ error: "文档不存在" }, 404);

  // 删行（级联删 chunks）
  const { error: delErr } = await supabase
    .from("documents")
    .delete()
    .eq("id", id);
  if (delErr) {
    console.error("删除文档失败", delErr);
    return json({ error: "删除失败，请稍后重试" }, 500);
  }

  // 原文件 + 派生 markdown（extract.md）best-effort 清理，失败不阻断。
  // 派生路径按约定推导（extractMdPath）；旧文档无派生文件时 remove 无匹配也无妨。
  const paths = [extractMdPath(user.id, id)];
  if (doc.storage_path) paths.push(doc.storage_path);
  await supabase.storage.from(STORAGE_BUCKET).remove(paths);
  return json({ ok: true });
}
