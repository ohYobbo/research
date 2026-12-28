import { createClient } from "@/lib/supabase/server";
import { asChatMessages } from "@/lib/ai/messages";
import type { Conversation } from "./types";

const TABLE = "conversations";

export interface ConversationView {
  conversation: Conversation;
  /** 当前登录用户是否为该会话 owner */
  isOwner: boolean;
}

/**
 * 服务端按 id 载入会话（用于 /c/[id] 的 SSR）。
 * 会话 RLS 为 owner-only：非 owner（或不存在）读不到 → 返回 null；故能读到即为自己的会话。
 * 分享走独立的「单轮快照」表（见 shares.server.ts），不再经此处的会话行。
 *
 * 错误语义与客户端 getConversation 对齐：查询报错（DB 瞬时故障）→ 抛错走错误边界；
 * 查不到 → null。此前报错也归并为 null，登录用户会因一次 DB 抖动被误弹到登录页。
 */
export async function getConversationForViewer(
  id: string,
): Promise<ConversationView | null> {
  const supabase = await createClient();
  const [{ data: userData }, { data, error }] = await Promise.all([
    supabase.auth.getUser(),
    supabase
      .from(TABLE)
      .select("id, title, messages, created_at, updated_at, user_id")
      .eq("id", id)
      .maybeSingle(),
  ]);
  if (error) {
    console.error("载入会话失败", error);
    throw new Error("载入会话失败，请稍后重试");
  }
  if (!data) return null;
  const viewerId = userData?.user?.id ?? null;
  const conversation: Conversation = {
    id: data.id as string,
    title: data.title as string,
    messages: asChatMessages(data.messages),
    createdAt: data.created_at as string,
    updatedAt: data.updated_at as string,
  };
  return {
    conversation,
    isOwner: viewerId != null && data.user_id === viewerId,
  };
}
