import type { SupabaseClient } from "@supabase/supabase-js";

const STORAGE_BUCKET = "documents";

/** 只清理超过该年龄的候选：保护正在编辑中的草稿附件（上传了还没发送第一问） */
const ORPHAN_MIN_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * 清理当前用户的「孤儿会话附件」：conversation_id 指向的会话已不存在——
 * 典型来源是输入框附件预生成的草稿会话 id 从未发送成会话，以及历史上删会话
 * 尚未级联清附件时期的遗留。这类文档在「会话附件」「全局文档库」两处都列不出来，
 * 用户看不见也删不掉，却一直占文档配额。
 *
 * 连带清理：删 documents 行（外键级联删 document_chunks 向量），best-effort 删原文件。
 * 全程 best-effort：任何一步失败都返回已清数（0），不打断调用方主流程。
 * RLS 限定本人：所有查询/删除只命中当前用户自己的数据。
 */
export async function sweepOrphanAttachments(
  supabase: SupabaseClient,
): Promise<number> {
  try {
    const cutoff = new Date(Date.now() - ORPHAN_MIN_AGE_MS).toISOString();
    const { data: docs, error } = await supabase
      .from("documents")
      .select("id, storage_path, conversation_id")
      .not("conversation_id", "is", null)
      .lt("created_at", cutoff);
    if (error || !docs || docs.length === 0) return 0;

    const convIds = [...new Set(docs.map((d) => d.conversation_id as string))];
    const { data: convs, error: convErr } = await supabase
      .from("conversations")
      .select("id")
      .in("id", convIds);
    if (convErr) return 0;
    const alive = new Set((convs ?? []).map((c) => c.id as string));
    const orphans = docs.filter((d) => !alive.has(d.conversation_id as string));
    if (orphans.length === 0) return 0;

    const ids = orphans.map((d) => d.id as string);
    const { error: delErr } = await supabase
      .from("documents")
      .delete()
      .in("id", ids);
    if (delErr) return 0;

    const paths = orphans
      .map((d) => d.storage_path as string | null)
      .filter((p): p is string => !!p);
    if (paths.length > 0) {
      await supabase.storage.from(STORAGE_BUCKET).remove(paths);
    }
    return ids.length;
  } catch (e) {
    console.error("清理孤儿附件失败", e);
    return 0;
  }
}
