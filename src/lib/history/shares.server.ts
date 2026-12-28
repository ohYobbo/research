import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { asChatMessages } from "@/lib/ai/messages";
import type { SharedTurn } from "./types";

const TABLE = "shared_turns";

/**
 * 服务端取分享快照（用于 /share/[id] 的 SSR）。
 * RLS：`select using (true)`——匿名/登录用户都可读。查不到返回 null。
 * cache()：同一请求内 generateMetadata 与页面渲染各调一次，只查一次库
 * （RSC 渲染外无 cache dispatcher 时直通原函数，单测不受记忆化影响）。
 */
export const getSharedTurn = cache(
  async (id: string): Promise<SharedTurn | null> => {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from(TABLE)
      .select("id, title, messages")
      .eq("id", id)
      .maybeSingle();
    if (error || !data) return null;
    return {
      id: data.id as string,
      title: data.title as string,
      messages: asChatMessages(data.messages),
    };
  },
);
