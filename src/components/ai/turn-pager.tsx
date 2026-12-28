"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { DUR, EASE_OUT_STRONG } from "@/lib/motion";
import { Tooltip } from "@/components/ui/tooltip";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useScrollToBottom } from "@/components/layout/use-scroll-to-bottom";
import { useOverscrollPager } from "@/lib/ai/use-overscroll-pager";

export interface TurnPagerProps {
  /** 当前轮序号（0-based，0 = 最早一轮） */
  index: number;
  /** 总轮数（含正在生成的实时轮） */
  count: number;
  /** 是否允许翻轮（流式期间锁定为 false） */
  canPage: boolean;
  onPrev: () => void;
  onNext: () => void;
  /** 固定在内容区顶部的头部（如输入框）：sticky 悬浮，下方内容滚动时从其下方穿过 */
  header?: ReactNode;
  /** 当前轮已渲染内容 */
  children: ReactNode;
}

/**
 * 逐轮回看的内容区:滚动容器 + 越界翻轮手势(橡皮筋阻尼)+ 方向滑入动效 +
 * 翻轮指示器(当前/总数 + 上下箭头) + 键盘(到边缘 ↑/↓ 翻轮)+ 悬浮「滚到底」按钮。
 */
export function TurnPager({
  index,
  count,
  canPage,
  onPrev,
  onNext,
  header,
  children,
}: TurnPagerProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { isAtBottom, scrollToBottom } = useScrollToBottom(scrollRef, [index]);

  const canPrev = canPage && index > 0;
  const canNext = canPage && index < count - 1;

  const { offset } = useOverscrollPager({
    scrollRef,
    enabled: canPage,
    canPrev,
    canNext,
    onPrev,
    onNext,
  });

  // 切轮后回到顶部:每轮从其提问看起
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [index]);

  // 记录上一序号以确定滑入方向(向新=从下进,向旧=从上进)。
  // 用「渲染期派生 state」官方写法（随 prop 变化即时调整），避免渲染期读写 ref。
  const [prevIndex, setPrevIndex] = useState(index);
  const [direction, setDirection] = useState(0);
  if (index !== prevIndex) {
    setDirection(index > prevIndex ? 1 : -1);
    setPrevIndex(index);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!canPage) return;
    // 焦点在输入框里时不抢方向键（避免打字时误翻轮）
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
    const el = scrollRef.current;
    if (!el) return;
    const atTop = el.scrollTop <= 0;
    const atBottom = el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
    if ((e.key === "ArrowUp" || e.key === "PageUp") && atTop && canPrev) {
      e.preventDefault();
      onPrev();
    } else if (
      (e.key === "ArrowDown" || e.key === "PageDown") &&
      atBottom &&
      canNext
    ) {
      e.preventDefault();
      onNext();
    }
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        tabIndex={0}
        onKeyDown={onKeyDown}
        data-testid="turn-pager-scroll"
        className="min-h-0 flex-1 overflow-y-auto outline-none [overscroll-behavior:contain]"
      >
        {header && (
          <div className="sticky top-0 z-20 mx-auto w-full max-w-3xl px-6 pt-4 pb-2">
            {header}
          </div>
        )}
        <motion.div style={{ y: offset }}>
          {/* 切入用 CSS 关键帧（非 JS 驱动）：按翻页方向滑入，key={index} 让每轮重挂载以重放。
              静止态即可见——旧 iOS(<16.4) 首屏 JS 因 lookbehind 报错、hydration 夭折时，
              整轮问答仍必然显示（issue #5）；prefers-reduced-motion 由 CSS 内 media query 兜。 */}
          <div key={index} className={direction >= 0 ? "enter-up-lg" : "enter-down-lg"}>
            {children}
          </div>
        </motion.div>
      </div>

      {/* 翻轮指示器:>1 轮才出，箭头可点，便于发现「能翻轮」 */}
      {count > 1 && (
        <div
          data-testid="turn-indicator"
          className="pointer-events-none absolute right-3 top-1/2 z-10 flex -translate-y-1/2 flex-col items-center gap-1.5"
        >
          <Tooltip label="上一轮">
            <button
              type="button"
              onClick={onPrev}
              disabled={!canPrev}
              aria-label="上一轮"
              className="pressable hit-44 relative pointer-events-auto flex size-7 items-center justify-center rounded-full border border-hairline bg-canvas text-steel transition hover:text-ink disabled:opacity-30"
            >
              <ChevronUp size={15} />
            </button>
          </Tooltip>
          <span className="text-[11px] tabular-nums text-steel">
            {index + 1}/{count}
          </span>
          <Tooltip label="下一轮">
            <button
              type="button"
              onClick={onNext}
              disabled={!canNext}
              aria-label="下一轮"
              className="pressable hit-44 relative pointer-events-auto flex size-7 items-center justify-center rounded-full border border-hairline bg-canvas text-steel transition hover:text-ink disabled:opacity-30"
            >
              <ChevronDown size={15} />
            </button>
          </Tooltip>
        </div>
      )}

      {/* 悬浮「滚到底」:当前轮内容超出视口时淡入（从 ChatView 迁入） */}
      <AnimatePresence>
        {!isAtBottom && (
          <motion.button
            key="scroll-to-bottom"
            type="button"
            onClick={scrollToBottom}
            aria-label="滚动到底部"
            initial={{ opacity: 0, transform: "translateX(-50%) translateY(8px)" }}
            animate={{ opacity: 1, transform: "translateX(-50%) translateY(0px)" }}
            exit={{
              opacity: 0,
              transform: "translateX(-50%) translateY(8px)",
              transition: { duration: DUR.overlayOut, ease: EASE_OUT_STRONG },
            }}
            transition={{ duration: DUR.menu, ease: EASE_OUT_STRONG }}
            className="pressable hit-44 absolute bottom-6 left-1/2 flex size-9 items-center justify-center rounded-full border border-hairline bg-canvas text-ink shadow-md transition-colors hover:bg-surface"
          >
            <ChevronDown size={18} />
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
