import { cache } from "react";
import { asChatMessages } from "@/lib/ai/messages";
import { getAdminDb } from "@/lib/firebase/admin";
import type { SharedTurn } from "./types";

const COLLECTION = "shared_turns";

/**
 * 服务端取分享快照（用于 /share/[id] 的 SSR）。
 * 匿名/登录用户均可查看分享页；通过服务端 Admin SDK 按文档 ID 精确读取，
 * 无需在 firestore.rules 里开放公开 list/read 权限。
 */
export const getSharedTurn = cache(
  async (id: string): Promise<SharedTurn | null> => {
    try {
      const snap = await getAdminDb().collection(COLLECTION).doc(id).get();
      if (!snap.exists) return null;
      const data = snap.data()!;
      return {
        id: snap.id,
        title: typeof data.title === "string" ? data.title : "",
        messages: asChatMessages(data.messages),
      };
    } catch {
      return null;
    }
  },
);
