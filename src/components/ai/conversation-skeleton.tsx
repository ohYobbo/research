import { Skeleton } from "@/components/ui/skeleton";

/**
 * 会话切换 / 直链加载时的内容区骨架，作为 `/c/[id]` 与 `/share/[id]` 的 loading.tsx 兜底——
 * 导航立刻提交、内容区先出骨架，数据就绪后替换为真实会话，实现「点击即切换、停顿留在内容区」。
 *
 * 这里只负责**把骨架放到对的位置**（对齐 AiInteraction 的 `max-w-3xl px-6` 容器），
 * 条子本身交给通用 Skeleton——见它的注释：骨架不按位置定制版式，只给行数。
 */
export function ConversationSkeleton() {
  return (
    <main
      aria-hidden
      data-testid="conversation-skeleton"
      className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-6"
    >
      <Skeleton rows={6} className="py-8" />
    </main>
  );
}
