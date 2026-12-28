import { isUuid } from "@/lib/api/uuid";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const STORAGE_BUCKET = "documents";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * 删除一个会话，并连带清理它的会话附件（输入框「+」上传、conversation_id 指向本会话的文档）：
 * 先删这些文档行（外键级联删其 document_chunks 向量），best-effort 清理原文件，再删会话行。
 * 已「存入文档库」升格为全局的文档（conversation_id 为空）不属于任何会话，不受影响。
 * RLS 限定本人：文档与会话的查询/删除都只命中当前用户自己的数据。
 */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!isUuid(id)) return json({ error: "会话 id 不是合法 UUID" }, 400);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "未登录" }, 401);

  // 先核对会话归属（RLS 下查不到 = 非本人或不存在）：不核对的话，
  // 对别人的会话 id 一路「删附件 0 行、删会话 0 行」也返回 ok:true
  const { data: conv, error: convErr } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", id)
    .single();
  if (convErr || !conv) return json({ error: "会话不存在" }, 404);

  // 本会话的附件文档
  const { data: docs, error: selErr } = await supabase
    .from("documents")
    .select("id, storage_path")
    .eq("conversation_id", id);
  if (selErr) {
    console.error("读取会话附件失败", selErr);
    return json({ error: "读取会话附件失败，请稍后重试" }, 500);
  }

  if (docs && docs.length > 0) {
    const ids = docs.map((d) => d.id as string);
    // 删文档行（级联删 document_chunks）
    const { error: delDocsErr } = await supabase
      .from("documents")
      .delete()
      .in("id", ids);
    if (delDocsErr) {
      console.error("删除会话附件失败", delDocsErr);
      return json({ error: "删除会话附件失败，请稍后重试" }, 500);
    }
    // 原文件 best-effort 清理，失败不阻断
    const paths = docs
      .map((d) => d.storage_path as string | null)
      .filter((p): p is string => !!p);
    if (paths.length > 0) {
      await supabase.storage.from(STORAGE_BUCKET).remove(paths);
    }
  }

  // 删会话行
  const { error: delConvErr } = await supabase
    .from("conversations")
    .delete()
    .eq("id", id);
  if (delConvErr) {
    console.error("删除会话失败", delConvErr);
    return json({ error: "删除会话失败，请稍后重试" }, 500);
  }
  return json({ ok: true });
}
