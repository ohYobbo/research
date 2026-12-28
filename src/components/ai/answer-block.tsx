"use client";

import type { SourceRef } from "@/lib/ai/types";
import { StreamingMarkdown } from "./streaming-markdown";

export interface AnswerBlockProps {
  text: string;
  streaming: boolean;
  /** 联网作答的引用来源；正文中的 [n] 会渲染成内联网站来源标签（点击直跳来源 url） */
  sources?: SourceRef[];
}

// 入场淡入用 CSS 类 enter-up（非 Framer Motion）：静止态即可见，旧 iOS(<16.4) 上
// 即便首屏 JS 因 lookbehind 解析报错而 hydration 夭折，SSR 出的回答正文仍必然显示（issue #5）。
export function AnswerBlock({ text, streaming, sources }: AnswerBlockProps) {
  return (
    <div
      data-testid="answer-block"
      aria-live="polite"
      className="enter-up w-full text-base leading-relaxed text-charcoal"
    >
      <StreamingMarkdown text={text} streaming={streaming} sources={sources} />
    </div>
  );
}
