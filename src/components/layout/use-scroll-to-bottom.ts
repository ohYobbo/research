"use client";

import { useCallback, useEffect, useState, type RefObject } from "react";

/** 距底部多少像素内算"已到底"（容差，避免 1px 抖动反复显隐） */
const BOTTOM_THRESHOLD = 24;

/**
 * 跟踪滚动容器是否已到底部，并提供平滑滚到底部的方法。
 * 监听 scroll 事件 + ResizeObserver（答案流式增长、未滚动时也要重算）。
 * deps 变化时重新挂监听（如会话 remount 后内容元素换了）。
 *
 * 注意：setState 只在事件/RO 回调里触发，不在 effect 体内同步调用，避免 set-state-in-effect。
 */
export function useScrollToBottom(
  ref: RefObject<HTMLElement | null>,
  deps: unknown[] = [],
): { isAtBottom: boolean; scrollToBottom: () => void } {
  const [isAtBottom, setIsAtBottom] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const update = () => {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
      setIsAtBottom(distance <= BOTTOM_THRESHOLD);
    };

    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    const content = el.firstElementChild;
    if (content) ro.observe(content);

    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, ...deps]);

  const scrollToBottom = useCallback(() => {
    const el = ref.current;
    el?.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [ref]);

  return { isAtBottom, scrollToBottom };
}
