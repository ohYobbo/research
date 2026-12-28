"use client";

/**
 * /c/[id] 的错误边界：SSR 载入会话遇 DB 瞬时故障时展示重试，
 * 而不是（此前的行为）把报错归并为「查不到」误将登录用户弹去登录页。
 */
export default function ConversationError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <div className="flex w-full flex-1 flex-col items-center justify-center gap-3 px-6 py-16">
      <p className="text-sm text-steel">会话加载失败，请稍后重试</p>
      <button
        type="button"
        onClick={reset}
        className="rounded-full border border-hairline px-4 py-1.5 text-sm text-charcoal transition-colors hover:bg-surface"
      >
        重试
      </button>
    </div>
  );
}
