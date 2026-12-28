"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";

export interface TypewriterOptions {
  /** 巡航速度：每帧揭示的码点数（积压不大时的稳定节奏），默认 2 */
  charsPerFrame?: number;
}

// 积压追赶窗口：每帧至少揭示「当前积压 / 30」个码点，即目标 ~30 帧（60fps 下 0.5s）
// 内清空积压。快流下揭示速度随积压线性上调，不再恒定 2 字/帧越拖越远；
// 流结束前积压已基本收敛，避免「结束瞬间从半途跳到全文」的突兀跳变。
const CATCHUP_FRAMES = 30;

/**
 * 打字机平滑层：以 requestAnimationFrame 的稳定节奏，把目标 text 逐步揭示，
 * 返回"已揭示前缀"。active=false（流结束）或减少动画偏好时立即补全为全文。
 * 把网络 token 突发解耦为稳定帧，避免"视频变幻灯片"。
 *
 * 性能：已揭示前缀在帧回调里增量拼接（每帧 O(新增量)），不再每帧对全文
 * slice+join（那会随文本变长退化为 O(n²)）。text 视为 append-only 流；
 * 变短（新一轮开始清空）时重置从头揭示。
 */
export function useTypewriter(
  text: string,
  active: boolean,
  options: TypewriterOptions = {},
): string {
  const base = Math.max(1, options.charsPerFrame ?? 2);
  const reduce = useReducedMotion();
  const chars = useMemo(() => Array.from(text), [text]);
  const total = chars.length;
  const animate = active && !reduce;
  // 已揭示前缀（增量拼接）；码点数另存 ref 供帧回调读写，不在 render 期碰 ref
  const [display, setDisplay] = useState("");
  const revealedRef = useRef(0);

  // 新一轮开始（text 清空/变短）：重置进度。用 layoutEffect 在绘制前完成，
  // 避免上一轮残留前缀闪现一帧。
  useLayoutEffect(() => {
    if (revealedRef.current > total) {
      revealedRef.current = 0;
      setDisplay("");
    }
  }, [total]);

  useEffect(() => {
    if (!animate) return;
    if (revealedRef.current >= total) return;
    let raf = 0;
    const tick = () => {
      const from = Math.min(revealedRef.current, total);
      const backlog = total - from;
      const step = Math.max(base, Math.ceil(backlog / CATCHUP_FRAMES));
      const next = Math.min(from + step, total);
      const delta = chars.slice(from, next).join("");
      revealedRef.current = next;
      setDisplay((prev) => prev + delta); // 在异步帧回调里调用，非 effect 体内同步 setState
      if (next < total) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [animate, total, chars, base]);

  // 不动画（流结束或减少动画偏好）：直接派生全文，无需 setState
  if (!animate) return text;
  return display;
}
