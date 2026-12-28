"use client";

import { useEffect, useRef, type RefObject } from "react";
import { animate, useMotionValue, type MotionValue } from "motion/react";

// 松手未翻轮的橡皮筋弹回：欠阻尼，带可见回弹（弹簧手感的来源）。
const SPRING_BACK = { type: "spring", stiffness: 360, damping: 20 } as const;
// 翻轮提交时归零：偏紧、回弹小，把弹簧的主观感让给新一轮的切入动效，避免两段回弹打架。
const SPRING_COMMIT = { type: "spring", stiffness: 460, damping: 30 } as const;

/**
 * 纯决策：到达边缘后继续往边缘外推，返回越界方向。
 * delta<0 视为「上滑」（到顶继续上滑 → 上一轮 -1）；delta>0 为「下滑」（到底继续下滑 → 下一轮 +1）。
 * 未到对应边缘、或该方向不可翻，返回 0（交还原生滚动）。
 */
export function overscrollDirection(
  atTop: boolean,
  atBottom: boolean,
  delta: number,
  canPrev: boolean,
  canNext: boolean,
): -1 | 0 | 1 {
  if (delta < 0 && atTop && canPrev) return -1;
  if (delta > 0 && atBottom && canNext) return 1;
  return 0;
}

/** 橡皮筋衰减位移：累积越界量 acc → 带阻尼、封顶的可视位移（上滑得正、内容下移）。 */
export function dampedOffset(acc: number, factor: number, cap: number): number {
  const v = -acc * factor;
  return Math.max(-cap, Math.min(cap, v));
}

export interface OverscrollPagerOptions {
  scrollRef: RefObject<HTMLElement | null>;
  /** 流式期间等场景置 false，整套手势失效、交还原生滚动 */
  enabled: boolean;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  threshold?: number;
  factor?: number;
  cap?: number;
}

/**
 * 内容区「逐轮回看」的越界翻页手势：滚到边缘还继续推才切换，带橡皮筋阻尼与回弹。
 * wheel + touch 都接管；一次连续滚动只切一轮（停下约 140ms 解锁），避免一甩翻好几轮。
 * 返回 offset（MotionValue）供外层做橡皮筋位移。
 */
export function useOverscrollPager(
  opts: OverscrollPagerOptions,
): { offset: MotionValue<number> } {
  const { scrollRef } = opts;
  // 翻轮提交阈值：越界累计量达到它才切换。调高 = 需更用力/更长地往边缘外推才翻，
  // 避免到边缘轻轻一滑就误翻；略高于橡皮筋封顶 cap，手感是「拉到满再多推一点才翻」。
  const threshold = opts.threshold ?? 150;
  const factor = opts.factor ?? 0.3;
  const cap = opts.cap ?? 140;

  const offset = useMotionValue(0);
  const acc = useRef(0);
  const committed = useRef(false);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 用 ref 持有最新开关/回调，避免频繁重绑事件监听（在 effect 里更新，不在渲染期写）
  const stateRef = useRef(opts);
  useEffect(() => {
    stateRef.current = opts;
  });

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const springBack = () => {
      acc.current = 0;
      committed.current = false;
      animate(offset, 0, SPRING_BACK);
    };

    const edges = () => ({
      atTop: el.scrollTop <= 0,
      atBottom: el.scrollHeight - el.clientHeight - el.scrollTop <= 1,
    });

    const commit = (dir: -1 | 1) => {
      committed.current = true;
      acc.current = 0;
      animate(offset, 0, SPRING_COMMIT);
      if (dir < 0) stateRef.current.onPrev();
      else stateRef.current.onNext();
    };

    const onWheel = (e: WheelEvent) => {
      const s = stateRef.current;
      if (!s.enabled) return;
      const { atTop, atBottom } = edges();
      const dir = overscrollDirection(atTop, atBottom, e.deltaY, s.canPrev, s.canNext);
      if (dir === 0) {
        if (acc.current !== 0 && !committed.current) springBack();
        return;
      }
      e.preventDefault();
      // 每次越界滚动都重置停止计时；停约 140ms 才回弹/解锁，保证一次手势只切一轮
      if (stopTimer.current) clearTimeout(stopTimer.current);
      stopTimer.current = setTimeout(springBack, 140);
      if (committed.current) return;
      acc.current += e.deltaY;
      offset.set(dampedOffset(acc.current, factor, cap));
      if (Math.abs(acc.current) >= threshold) commit(dir);
    };

    let touchY = 0;
    const onTouchStart = (e: TouchEvent) => {
      touchY = e.touches[0]?.clientY ?? 0;
      committed.current = false;
      acc.current = 0;
    };
    const onTouchMove = (e: TouchEvent) => {
      const s = stateRef.current;
      if (!s.enabled || committed.current) return;
      const y = e.touches[0]?.clientY ?? touchY;
      const delta = touchY - y; // 手指上移 = 内容下滚 = delta>0
      const { atTop, atBottom } = edges();
      const dir = overscrollDirection(atTop, atBottom, delta, s.canPrev, s.canNext);
      if (dir === 0) return;
      e.preventDefault();
      acc.current += delta;
      touchY = y;
      offset.set(dampedOffset(acc.current, factor, cap));
      if (Math.abs(acc.current) >= threshold) commit(dir);
    };
    const onTouchEnd = () => {
      if (acc.current !== 0 && !committed.current) springBack();
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      if (stopTimer.current) clearTimeout(stopTimer.current);
    };
  }, [scrollRef, offset, threshold, factor, cap]);

  return { offset };
}
