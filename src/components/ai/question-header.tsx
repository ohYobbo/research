"use client";

import { memo } from "react";
import { FileText } from "lucide-react";
import ShinyText from "@/components/ui/ShinyText/ShinyText";
import type { MessageAttachment } from "@/lib/ai/types";

export interface QuestionHeaderProps {
  text: string;
  /** 该轮提问携带的附件（发送时从输入框落到此处，只读展示） */
  attachments?: MessageAttachment[];
}

/**
 * 内容区「提问头」：回显当前轮（或载入历史会话的最后一轮）用户提问。
 * 右对齐气泡（ChatGPT / iMessage 风格）——靠气泡形状 + 独立底色与下方
 * 回答正文（charcoal、贴左、无底色）拉开层次，呈现「一问一答」的对话感。
 * 气泡文案叠加 ShinyText 扫光，一道金属高光横扫提问，进一步与回答区分。
 * 带附件时在气泡上方右对齐展示只读 chip（发送后附件从输入框落到此处）。
 * memo：流式期间 text/attachments 引用稳定，问题气泡（含 ShinyText 扫光）不随每 token 重渲染。
 * 入场淡入用 CSS 类 enter-up（非 Framer Motion）：静止态即可见，旧 iOS(<16.4) 上 JS
 * 因 lookbehind 报错而 hydration 夭折时，SSR 出的提问仍必然显示（issue #5）。
 */
export const QuestionHeader = memo(function QuestionHeader({
  text,
  attachments,
}: QuestionHeaderProps) {
  return (
    <div
      data-testid="question-header"
      className="enter-up flex w-full flex-col items-end gap-1.5"
    >
      {attachments && attachments.length > 0 && (
        <div className="flex max-w-[80%] flex-wrap justify-end gap-2">
          {attachments.map((a) => (
            <span
              key={a.id}
              className="inline-flex max-w-52 items-center gap-1.5 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs"
            >
              <FileText size={13} className="shrink-0 text-steel" />
              <span className="min-w-0 truncate text-charcoal" title={a.name}>
                {a.name}
              </span>
            </span>
          ))}
        </div>
      )}
      <div className="max-w-[80%] rounded-2xl rounded-tr-sm border border-hairline bg-surface px-4 py-2.5 text-base leading-relaxed">
        <ShinyText text={text} />
      </div>
    </div>
  );
});
