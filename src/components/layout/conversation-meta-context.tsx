"use client";

import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { MessageAttachment, SourceRef } from "@/lib/ai/types";

/** 待分享的「当前一轮」内容（问/答 + 该轮来源/附件），由主聊天区按当前查看轮登记上来 */
export interface SharedTurnDraft {
  question: string;
  answer: string;
  sources?: SourceRef[];
  attachments?: MessageAttachment[];
}

export interface ConversationMeta {
  /** 当前打开的、属于自己的会话 id */
  id: string;
  /** 当前正在查看的那一轮，供顶栏「分享当前轮」生成单轮快照 */
  turn: SharedTurnDraft;
}

interface ConversationMetaContextValue {
  /** 当前会话 meta；null 表示新会话 / 分享视图 / 直播未完成轮——此时不显示分享按钮 */
  meta: ConversationMeta | null;
  setMeta: (meta: ConversationMeta | null) => void;
}

const Ctx = createContext<ConversationMetaContextValue | null>(null);

/**
 * 当前会话 meta：主聊天区（page）把「自己拥有的会话 id + 当前查看轮」登记上来，
 * 供持久顶栏（layout）的分享按钮读取。owner 与当前轮 URL 无法表达，故走 context。
 */
export function ConversationMetaProvider({ children }: { children: ReactNode }) {
  const [meta, setMeta] = useState<ConversationMeta | null>(null);
  const value = useMemo(() => ({ meta, setMeta }), [meta]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useConversationMeta(): ConversationMetaContextValue {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useConversationMeta 必须在 ConversationMetaProvider 内使用");
  return ctx;
}
