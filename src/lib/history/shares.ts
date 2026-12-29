import type { ChatMessage } from "@/lib/ai/types";

export interface CreateSharedTurnArgs {
  /** 该轮提问（截断），作分享页标题与续聊会话标题 */
  title: string;
  /** 恰好该轮的 [user, assistant] 两条消息 */
  messages: ChatMessage[];
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error || fallback;
}

/**
 * 创建一条「单轮快照」分享：把当前轮定格存一行，返回快照 id（链接为 /share/{id}）。
 */
export async function createSharedTurn(
  args: CreateSharedTurnArgs,
): Promise<string> {
  const res = await fetch("/api/shares", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, `创建分享失败（${res.status}）`));
  }
  const data = (await res.json()) as { id?: string };
  if (!data?.id) throw new Error("创建分享未返回 id");
  return data.id;
}

export interface SharedTurnSummary {
  id: string;
  title: string;
  createdAt: string;
}

/**
 * 列出当前用户创建的全部分享快照（按创建时间倒序），供「管理我的分享」。
 */
export async function listSharedTurns(): Promise<SharedTurnSummary[]> {
  const res = await fetch("/api/shares", { cache: "no-store" });
  if (res.status === 401) return [];
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, `读取分享失败（${res.status}）`));
  }
  const data = (await res.json()) as { items?: SharedTurnSummary[] };
  return data.items ?? [];
}

/**
 * 撤销分享：删除快照文档，旧链接立即失效（分享页 404）。
 */
export async function deleteSharedTurn(id: string): Promise<void> {
  const res = await fetch(`/api/shares/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, `撤销分享失败（${res.status}）`));
  }
}
