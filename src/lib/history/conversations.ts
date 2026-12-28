import { createClient } from "@/lib/supabase/client";
import type { ChatMessage } from "@/lib/ai/types";
import { asChatMessages } from "@/lib/ai/messages";
import type { Conversation, ConversationSummary } from "./types";

const TABLE = "conversations";

export interface ConversationPage {
  items: ConversationSummary[];
  /** 是否还有更早的会话（可继续以最后一项的 updatedAt 为 before 翻页） */
  hasMore: boolean;
}

export interface ListConversationsOptions {
  /** 页大小，默认 30 */
  limit?: number;
  /** keyset 游标：只取 updated_at 严格早于该时间的会话（上一页最后一项的 updatedAt） */
  before?: string;
}

export async function listConversations(
  opts: ListConversationsOptions = {},
): Promise<ConversationPage> {
  const { limit = 30, before } = opts;
  const supabase = createClient();
  // 显式按 user_id 过滤作纵深防御：当前 RLS 已是 owner-only（旧的 select-shared
  // 策略随分享重构删除，见 20260625_shared_turns.sql），但列表正确性不应单赖库端策略。
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { items: [], hasMore: false };
  // keyset 分页：多取 1 条判断 hasMore；严格 lt 在 updated_at 毫秒级撞点时可能跳过
  // 同刻的另一条（客户端每次 upsert 写当前时间，实际几乎不可能撞），不为侧栏引入复合游标。
  let query = supabase
    .from(TABLE)
    .select("id, title, updated_at")
    .eq("user_id", user.id)
    .order("updated_at", { ascending: false })
    .limit(limit + 1);
  if (before) query = query.lt("updated_at", before);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = data ?? [];
  return {
    items: rows.slice(0, limit).map((r) => ({
      id: r.id as string,
      title: r.title as string,
      updatedAt: r.updated_at as string,
    })),
    hasMore: rows.length > limit,
  };
}

export async function getConversation(
  id: string,
): Promise<Conversation | null> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from(TABLE)
    .select("id, title, messages, created_at, updated_at")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return {
    id: data.id as string,
    title: data.title as string,
    messages: asChatMessages(data.messages),
    createdAt: data.created_at as string,
    updatedAt: data.updated_at as string,
  };
}

export interface UpsertConversationArgs {
  conversationId: string | null;
  title: string;
  messages: ChatMessage[];
  /**
   * 该会话是否尚未持久化（新会话 / 分享 fork 的首存）。
   * 省略时按 conversationId 是否为空推断（兼容旧行为）。
   * 为 true 时走 insert——若同时给了 conversationId（输入框附件预生成的 draft id），
   * 则以该 id 建会话，使先行上传的附件归属对得上。
   */
  isNew?: boolean;
  /**
   * 乐观锁基线：上一次 upsert 返回的 updatedAt。省略（如载入存档后的首存）时
   * 先读库获取基线再条件写。基线被并发写抢先（双标签页同开一条会话各自续问）时，
   * 把本轮新增追加到库里最新 messages 之上重试，双端轮次都不丢。
   */
  baseUpdatedAt?: string;
}

export interface UpsertConversationResult {
  id: string;
  /** 本次写入的 updated_at，作为下一次 upsert 的乐观锁基线 */
  updatedAt: string;
  /** 实际落库的完整 messages：冲突合并后可能比入参多出并发端的轮次 */
  messages: ChatMessage[];
}

// 冲突合并依赖的不变式：persistTurn 每轮恰好整对追加 [user, assistant] 两条，
// 故「本轮新增」恒为 messages 尾部两条，之前的都是发起本轮时的基线视图。
const TURN_SIZE = 2;

export async function upsertConversation(
  args: UpsertConversationArgs,
): Promise<UpsertConversationResult> {
  const supabase = createClient();
  const isNew = args.isNew ?? args.conversationId == null;

  // 已存在：仅更新 messages（不动 title，保留 renameConversation 的重命名）。
  // 条件更新（updated_at 未变才命中）防并发整包覆盖；未命中则读最新、追加本轮重试。
  if (!isNew && args.conversationId) {
    const id = args.conversationId;
    let base = args.baseUpdatedAt;
    let messages = args.messages;
    // 最多 3 轮：无基线时第 1 轮用于读基线；一次冲突读改写；再冲突即放弃报错
    for (let attempt = 0; attempt < 3; attempt++) {
      if (base) {
        const now = new Date().toISOString();
        const { data, error } = await supabase
          .from(TABLE)
          .update({ messages, updated_at: now })
          .eq("id", id)
          .eq("updated_at", base)
          .select("id");
        if (error) throw new Error(error.message);
        if ((data ?? []).length > 0) return { id, updatedAt: now, messages };
      }
      // 无基线或条件未命中：读库里最新，决定直写还是追加本轮
      const { data: row, error: readErr } = await supabase
        .from(TABLE)
        .select("messages, updated_at")
        .eq("id", id)
        .maybeSingle();
      if (readErr) throw new Error(readErr.message);
      if (!row) throw new Error("会话已被删除，本轮未能保存");
      const latest = asChatMessages(row.messages);
      // 基线视图 = 本轮两条之前的部分；库里更长说明并发端已落新轮，追加而非覆盖。
      // 若库尾两条与本轮相同（上次写实际已成功、仅响应丢失的重试），不重复追加。
      if (latest.length > messages.length - TURN_SIZE) {
        const ourTurn = messages.slice(-TURN_SIZE);
        const sameTurn =
          JSON.stringify(latest.slice(-TURN_SIZE)) === JSON.stringify(ourTurn);
        messages = sameTurn ? latest : [...latest, ...ourTurn];
      }
      base = row.updated_at as string;
    }
    throw new Error("保存冲突，请稍后重试");
  }

  // 新建：带 title；若给了预生成 id 则用它，否则交由 DB 生成
  const now = new Date().toISOString();
  const row: Record<string, unknown> = {
    title: args.title,
    messages: args.messages,
    updated_at: now,
  };
  if (args.conversationId) row.id = args.conversationId;
  const { data, error } = await supabase
    .from(TABLE)
    .insert(row)
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("插入会话未返回 id");
  return {
    id: (data as { id: string }).id,
    updatedAt: now,
    messages: args.messages,
  };
}

/** 重命名会话：只改 title，不动 updated_at（避免重命名把会话顶到列表最前） */
export async function renameConversation(
  id: string,
  title: string,
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase
    .from(TABLE)
    .update({ title })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

/**
 * 删除会话：走服务端路由，连带清理该会话的附件文档（行 + 向量 + 原文件）。
 * 不再直连 supabase 删——单纯删会话行会留下孤儿附件（见 /api/conversations/[id]）。
 */
export async function deleteConversation(id: string): Promise<void> {
  const res = await fetch(`/api/conversations/${id}`, { method: "DELETE" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error || `删除失败（${res.status}）`);
  }
}
