import { redirect } from "next/navigation";
import { ChatView } from "@/components/layout/chat-view";
import { getConversationForViewer } from "@/lib/history/conversations.server";

/**
 * 会话页：按 id SSR 直出自己的会话（刷新 / 直链不闪）。
 * 会话 RLS 为 owner-only，查不到（含旧 tab 切了账号/登出后再点历史、或本就不是自己的会话）
 * → 跳 /login：跨出主壳整体重挂，顺带清掉上一个账号残留在侧栏的私有会话标题；
 * 仍有效的登录态会被 middleware 弹回首页。分享改走 /share/[快照id]，与此处无关。
 * DB 瞬时错误则由数据层抛错、就近 error.tsx 边界展示重试——不与「查不到」混淆。
 */
export default async function ConversationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const view = await getConversationForViewer(id);
  if (!view) redirect("/login");
  return (
    <ChatView
      conversationId={view.conversation.id}
      initialSeed={{
        id: view.conversation.id,
        messages: view.conversation.messages,
      }}
    />
  );
}
