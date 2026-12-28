"use client";

import { useEffect, useRef, type RefObject } from "react";

/** 提前量：哨兵进入「容器可视区 + 这段距离」就开始取下一页，滚到底时数据通常已就位 */
const PREFETCH_MARGIN = "200px";

export interface UseInfiniteScrollOptions {
  /** 滚动容器，作为 IntersectionObserver 的 root；ref 为空则退回视口 */
  rootRef: RefObject<HTMLElement | null>;
  /** 挂在列表末尾的哨兵元素 */
  targetRef: RefObject<HTMLElement | null>;
  /** false 则整个断开监听（没有更多 / 正在加载 / 上次失败） */
  enabled: boolean;
  /** 哨兵进入视口时回调；调用方自己保证幂等与重入护栏 */
  onReachEnd: () => void;
  /** 提前量，默认 200px */
  rootMargin?: string;
}

/**
 * 滚动到底自动加载：观察列表末尾哨兵相对滚动容器的可见性，进入即回调。
 *
 * 不走 scroll 事件算距底（`use-scroll-to-bottom.ts` 那条路）：那要自己节流，
 * 且内容增长时还得靠 ResizeObserver 补算；IO 只在可见性真的变化时回调，更省也更准。
 *
 * **enabled 是「加载完还能不能再触发」的关键**，不只是个开关：IO 只报变化，
 * 一页加载完若哨兵仍在视口内（侧栏很高 / 条目很矮），它没有新变化可报，翻页就此卡死。
 * 加载期间 enabled 转 false 断开、加载完转回 true 重新 observe——IO 对新 observe 的目标
 * 会立即回一次当前可见性，于是自动续上下一页，直到哨兵被推出视口或调用方关掉 enabled。
 *
 * 环境不支持 IntersectionObserver（老 WebView / jsdom）时静默 no-op，
 * 调用方需自留一条手动兜底路径。
 */
export function useInfiniteScroll({
  rootRef,
  targetRef,
  enabled,
  onReachEnd,
  rootMargin = PREFETCH_MARGIN,
}: UseInfiniteScrollOptions): void {
  // 用 ref 持有最新回调，免得回调每次重建都要拆装 observer（在 effect 里更新，不在渲染期写）
  const handlerRef = useRef(onReachEnd);
  useEffect(() => {
    handlerRef.current = onReachEnd;
  });

  useEffect(() => {
    const target = targetRef.current;
    if (!enabled || !target) return;
    if (typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) handlerRef.current();
      },
      { root: rootRef.current, rootMargin },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [enabled, rootMargin, rootRef, targetRef]);
}
