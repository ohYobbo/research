import { createClient } from "@/lib/supabase/client";
import type { ChatMessage } from "@/lib/ai/types";

const TABLE = "shared_turns";

export interface CreateSharedTurnArgs {
  /** 该轮提问（截断），作分享页标题与续聊会话标题 */
  title: string;
  /** 恰好该轮的 [user, assistant] 两条消息 */
  messages: ChatMessage[];
}

/**
 * 创建一条「单轮快照」分享：把当前轮定格存一行，返回快照 id（链接为 /share/{id}）。
 * 仅登录用户可建——user_id 默认 auth.uid()，RLS 校验归属。
 */
export async function createSharedTurn(
  args: CreateSharedTurnArgs,
): Promise<string> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from(TABLE)
    .insert({ title: args.title, messages: args.messages })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("创建分享未返回 id");
  return (data as { id: string }).id;
}

export interface SharedTurnSummary {
  id: string;
  title: string;
  createdAt: string;
}

/**
 * 列出当前用户创建的全部分享快照（按创建时间倒序），供「管理我的分享」。
 * shared_turns 是公读表（select using true），必须显式按 user_id 过滤，
 * 否则会把别人的分享也列进来——这里的过滤是正确性要求，不只是纵深防御。
 */
export async function listSharedTurns(): Promise<SharedTurnSummary[]> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];
  const { data, error } = await supabase
    .from(TABLE)
    .select("id, title, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    id: r.id as string,
    title: r.title as string,
    createdAt: r.created_at as string,
  }));
}

/**
 * 撤销分享：删除快照行，旧链接立即失效（分享页 404）。
 * 归属由 RLS delete_own 兜底（删别人的行静默 0 命中）。
 */
export async function deleteSharedTurn(id: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.from(TABLE).delete().eq("id", id);
  if (error) throw new Error(error.message);
}
