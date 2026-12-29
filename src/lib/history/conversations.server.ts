import { asChatMessages } from "@/lib/ai/messages";
import { getAdminDb, getServerUser } from "@/lib/firebase/admin";
import type { Conversation } from "./types";

const COLLECTION = "conversations";

export interface ConversationView {
  conversation: Conversation;
  /** 当前登录用户是否为该会话 owner */
  isOwner: boolean;
}

/**
 * 服务端按 id 载入会话（用于 /c/[id] 的 SSR）。
 * 仅 owner 可读：非 owner（或不存在）返回 null；DB 瞬时故障抛错走错误边界。
 */
export async function getConversationForViewer(
  id: string,
): Promise<ConversationView | null> {
  const user = await getServerUser();
  if (!user) return null;

  let snap;
  try {
    snap = await getAdminDb().collection(COLLECTION).doc(id).get();
  } catch (error) {
    console.error("载入会话失败", error);
    throw new Error("载入会话失败，请稍后重试");
  }

  if (!snap.exists) return null;
  const data = snap.data()!;
  if (data.userId !== user.id) return null;

  const conversation: Conversation = {
    id: snap.id,
    title: typeof data.title === "string" ? data.title : "",
    messages: asChatMessages(data.messages),
    createdAt: typeof data.createdAt === "string" ? data.createdAt : "",
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : "",
  };
  return {
    conversation,
    isOwner: true,
  };
}
