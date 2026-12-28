import { ConversationSkeleton } from "@/components/ai/conversation-skeleton";

/**
 * 切换 / 直链 /c/[id] 时的 loading 边界:有它,导航会立刻提交(URL、侧栏高亮即时更新)
 * 并先渲染内容区骨架,服务端会话数据就绪后再替换——把加载停顿留在内容区,点击不再钝。
 */
export default function Loading() {
  return <ConversationSkeleton />;
}
