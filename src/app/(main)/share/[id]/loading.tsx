import { ConversationSkeleton } from "@/components/ai/conversation-skeleton";

/**
 * 切换 / 直链 /share/[id] 时的 loading 边界:同 /c/[id],导航即时提交并先出内容区骨架,
 * 分享会话数据就绪后替换,避免「点了没反应再整体换」的钝感。
 */
export default function Loading() {
  return <ConversationSkeleton />;
}
