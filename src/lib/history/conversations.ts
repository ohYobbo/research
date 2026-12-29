import type { ChatMessage } from "@/lib/ai/types";
import { asChatMessages } from "@/lib/ai/messages";
import type { Conversation, ConversationSummary } from "./types";

export interface ConversationPage {
  items: ConversationSummary[];
  /** 是否还有更早的会话（可继续以最后一项的 updatedAt 为 before 翻页） */
  hasMore: boolean;
}

export interface ListConversationsOptions {
  /** 页大小，默认 30 */
  limit?: number;
  /** keyset 游标：只取 updatedAt 严格早于该时间的会话（上一页最后一项的 updatedAt） */
  before?: string;
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error || fallback;
}

export async function listConversations(
  opts: ListConversationsOptions = {},
): Promise<ConversationPage> {
  const { limit = 30, before } = opts;
  const params = new URLSearchParams({ limit: String(limit) });
  if (before) params.set("before", before);
  const res = await fetch(`/api/conversations?${params.toString()}`, {
    cache: "no-store",
  });
  if (res.status === 401) return { items: [], hasMore: false };
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, `读取会话失败（${res.status}）`));
  }
  const data = (await res.json()) as {
    items?: ConversationSummary[];
    hasMore?: boolean;
  };
  return {
    items: data.items ?? [],
    hasMore: Boolean(data.hasMore),
  };
}

export async function getConversation(
  id: string,
): Promise<Conversation | null> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
    cache: "no-store",
  });
  if (res.status === 404 || res.status === 401) return null;
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, `读取会话失败（${res.status}）`));
  }
  const data = (await res.json()) as {
    id: string;
    title: string;
    messages: unknown;
    createdAt: string;
    updatedAt: string;
  };
  return {
    id: data.id,
    title: data.title,
    messages: asChatMessages(data.messages),
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

export interface UpsertConversationArgs {
  conversationId: string | null;
  title: string;
  messages: ChatMessage[];
  /**
   * 该会话是否尚未持久化（新会话 / 分享 fork 的首存）。
   * 省略时按 conversationId 是否为空推断。
   */
  isNew?: boolean;
  /** 乐观锁基线：上一次 upsert 返回的 updatedAt，由服务端 Firestore 事务合并冲突。 */
  baseUpdatedAt?: string;
}

export interface UpsertConversationResult {
  id: string;
  /** 本次写入的 updatedAt，作为下一次 upsert 的乐观锁基线 */
  updatedAt: string;
  /** 实际落库的完整 messages：冲突合并后可能比入参多出并发端的轮次 */
  messages: ChatMessage[];
}

export async function upsertConversation(
  args: UpsertConversationArgs,
): Promise<UpsertConversationResult> {
  const res = await fetch("/api/conversations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, `保存会话失败（${res.status}）`));
  }
  const data = (await res.json()) as {
    id: string;
    updatedAt: string;
    messages: unknown;
  };
  return {
    id: data.id,
    updatedAt: data.updatedAt,
    messages: asChatMessages(data.messages),
  };
}

/** 重命名会话：只改 title，不动 updatedAt（避免重命名把会话顶到列表最前） */
export async function renameConversation(
  id: string,
  title: string,
): Promise<void> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title }),
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, `重命名失败（${res.status}）`));
  }
}

/**
 * 删除会话：走服务端路由，连带清理该会话的附件文档（文档 + 向量分块 + GCS 文件）。
 */
export async function deleteConversation(id: string): Promise<void> {
  const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, `删除失败（${res.status}）`));
  }
}
