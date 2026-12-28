"use client";

import { useCallback, useEffect, useState } from "react";
import { Share2 } from "lucide-react";
import type { AiClient, ChatMessage } from "@/lib/ai/types";
import { AiInteraction } from "@/components/ai/ai-interaction";
import { ConversationSkeleton } from "@/components/ai/conversation-skeleton";
import { useHistory } from "./history-context";
import {
  useActiveConversation,
  type ConversationView,
} from "./active-conversation-context";

export interface ChatViewProps {
  /** 当前会话 id（来自路由 /c/[id]，自己拥有的）；新会话 / 分享视图为 undefined */
  conversationId?: string;
  /** SSR 直出的会话/分享种子，用于恢复显示与上下文 */
  initialSeed?: { id: string; messages: ChatMessage[] };
  /** 分享视图（/share/[id]）：续问即 fork 成访问者自己的副本 */
  fork?: boolean;
  /**
   * 未登录访问者（仅分享页）：续问、上传、新聊天等「主动调接口」的操作改为跳登录。
   * 已登录访问者在分享页继续对话则正常 fork 成自己的会话。
   */
  anon?: boolean;
  /** 透传给 AiInteraction，便于测试注入 mock 客户端 */
  client?: AiClient;
}

/**
 * 聊天主体入口：自有会话走 provider 驱动的「即时切换」路径（OwnedChatView），
 * 分享视图（fork）走独立的快照渲染路径（ShareChatView），二者互不影响。
 */
export function ChatView(props: ChatViewProps) {
  if (props.fork) return <ShareChatView {...props} />;
  return <OwnedChatView initialSeed={props.initialSeed} client={props.client} />;
}

/**
 * 自有会话内容区。切换动作（URL + 高亮 + 骨架）由 ActiveConversationProvider 做成纯客户端、
 * 零服务端往返，故冷启动只拖慢数据、拖不住切换；数据慢时显示骨架兜底。
 * - 硬加载 / 刷新 / 直链：用 SSR 种子初始化视图，直出不闪。
 * - 应用内切换：侧栏点选触发 pushState 换视图，本组件不重挂，按 provider.view 重渲。
 */
function OwnedChatView({
  initialSeed,
  client,
}: {
  initialSeed?: { id: string; messages: ChatMessage[] };
  client?: AiClient;
}) {
  const { refresh } = useHistory();
  const {
    view,
    initView,
    attachSavedId,
    setSurfaceActive,
    updateCache,
    setBeforeSwitch,
    setHasContent,
  } = useActiveConversation();
  // 是否已对本次挂载完成 initView：未完成时按 SSR 种子回退渲染，避免读到上一个挂载的残留视图闪一帧。
  const [inited, setInited] = useState(false);
  const seedKey = initialSeed?.id ?? "new";

  // 登记「自有会话内容面已挂载」：侧栏点选据此走 pushState 即时换视图。
  useEffect(() => {
    setSurfaceActive(true);
    return () => setSurfaceActive(false);
  }, [setSurfaceActive]);

  // 用 SSR 种子初始化/重置视图（seedKey 变化=真实导航进了另一条会话或回到首页）。
  useEffect(() => {
    initView(initialSeed);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setInited(true);
    return () => setInited(false);
    // initialSeed 在同一次挂载内身份稳定（page 仅在真实导航时重渲），按 seedKey 触发即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedKey, initView]);

  const handleSaved = useCallback(
    (id: string, messages: ChatMessage[], originKey: string) => {
      updateCache(id, messages); // 回写缓存：切走再切回不丢刚生成的一轮
      refresh(); // 侧栏列表刷新（新会话出现 / 重排到最前）
      // URL 升级 /c/{id}，不重挂、不丢刚生成的回答；originKey 让 provider 判断是否仍是当前实例的存档
      // （切走/新聊天后旧实例迟到的存档不劫持新空视图）。
      attachSavedId(id, originKey);
    },
    [refresh, attachSavedId, updateCache],
  );

  // 首帧（initView 副作用前）按 SSR 种子回退，避免闪骨架 / 闪上一条会话。
  const fallback: ConversationView = initialSeed
    ? { key: initialSeed.id, id: initialSeed.id, status: "live", seed: initialSeed }
    : { key: "new", id: null, status: "live" };
  const v = inited && view ? view : fallback;

  if (v.status === "loading") return <ConversationSkeleton />;
  if (v.status === "error") {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-sm text-steel">{v.error ?? "会话加载失败"}</p>
        {v.id && (
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-lg border border-hairline px-3 py-1.5 text-sm text-ink transition-colors hover:bg-surface"
          >
            重试
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <AiInteraction
        key={v.key}
        client={client}
        seed={v.seed}
        // 把本实例挂载时的 view.key 一并带上：迟到落库回调据此让 provider 识别是否已切走。
        onSaved={(id, messages) => handleSaved(id, messages, v.key)}
        onRegisterBeforeSwitch={setBeforeSwitch}
        onRegisterHasContent={setHasContent}
      />
    </div>
  );
}

/**
 * 分享视图：以 seed 为上下文，续问即 fork 成访问者自己的会话（首存 insert，URL 升级 /c/{id}）。
 * 快照不可从侧栏切换，故不接入会话切换 provider，保留独立的直出渲染。
 */
function ShareChatView({
  conversationId,
  initialSeed,
  anon = false,
  client,
}: ChatViewProps) {
  const { refresh } = useHistory();
  // fork 后（URL 已升级为自己的 /c/{id}）隐藏分享提示条
  const [forked, setForked] = useState(false);

  const handleSaved = useCallback(
    (id: string) => {
      refresh();
      // 分享会话被 fork：把 URL 指到「自己拥有的」那条会话。
      // 用 replaceState 而非路由导航——不重挂、不闪、不丢刚生成的回答。
      if (
        !conversationId &&
        typeof window !== "undefined" &&
        window.location.pathname !== `/c/${id}`
      ) {
        window.history.replaceState(null, "", `/c/${id}`);
        setForked(true);
      }
    },
    [conversationId, refresh],
  );

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {!forked && (
        <div className="flex shrink-0 items-center gap-2 border-b border-hairline bg-surface px-6 py-2 text-sm text-steel">
          <Share2 size={14} className="shrink-0" />
          <span>
            {anon
              ? "你正在查看分享的问答，登录后可基于它继续对话。"
              : "你正在查看分享的问答，继续提问会基于它生成你自己的会话。"}
          </span>
        </div>
      )}
      <AiInteraction
        key={conversationId ?? "new"}
        client={client}
        seed={initialSeed}
        onSaved={handleSaved}
        fork
        anon={anon}
      />
    </div>
  );
}
