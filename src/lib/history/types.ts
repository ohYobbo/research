import type { ChatMessage } from "@/lib/ai/types";

export interface ConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export interface Conversation extends ConversationSummary {
  messages: ChatMessage[];
  createdAt: string;
}

/**
 * 单轮分享快照：分享时把「当前那一轮」的 [user, assistant] 两条消息定格存一行。
 * 与会话解耦——是分享时刻的不可变副本，之后改原会话不影响已分享内容；可被任意人（含未登录）只读。
 */
export interface SharedTurn {
  id: string;
  /** 该轮提问（截断），分享页标题与续聊会话标题用 */
  title: string;
  /** 恰好该轮的 [user, assistant] 两条 ChatMessage */
  messages: ChatMessage[];
}
