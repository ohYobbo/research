"use client";

import { memo } from "react";
import { motion } from "motion/react";
import type { SkillState } from "@/lib/skills/types";
import ShinyText from "@/components/ui/ShinyText/ShinyText";
import { StreamingMarkdown } from "./streaming-markdown";
import { SkillChips } from "./skill-chips";

export interface ThinkingPanelProps {
  /** 思考文本（跨轮连续累积，整块渲染） */
  text: string;
  collapsed: boolean;
  elapsedMs: number;
  streaming?: boolean;
  skills?: SkillState[];
  onToggle: () => void;
}

function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

// memo：思考阶段 text 逐 token 增长本就要重渲染；进入回答阶段后 text/collapsed/elapsedMs
// 全部稳定（elapsedMs 只在首个 answer token 写一次），memo 让折叠面板不随答案 token 陪跑。
export const ThinkingPanel = memo(function ThinkingPanel({
  text,
  collapsed,
  elapsedMs,
  streaming = false,
  skills,
  onToggle,
}: ThinkingPanelProps) {
  const expanded = !collapsed;
  // 计数规则：真实技能本体逐个计；联网搜索（search）、文档库检索（knowledge）各无论几次合并计 1；
  // references 是技能的补充文件，不计入「用了 N 个技能」。
  const realSkillCount =
    skills?.filter(
      (s) =>
        s.kind !== "reference" &&
        s.kind !== "search" &&
        s.kind !== "knowledge",
    ).length ?? 0;
  const hasSearch = skills?.some((s) => s.kind === "search") ?? false;
  const hasKnowledge = skills?.some((s) => s.kind === "knowledge") ?? false;
  const skillCount =
    realSkillCount + (hasSearch ? 1 : 0) + (hasKnowledge ? 1 : 0);

  const collapsedLabel =
    skillCount > 0
      ? `已思考 ${formatSeconds(elapsedMs)} · 用了 ${skillCount} 个技能`
      : `已思考 ${formatSeconds(elapsedMs)}`;

  return (
    <div className="relative w-full rounded-2xl border border-hairline bg-surface">
      {/* 思考进行中：品牌绿流光沿边框环绕，折叠态下页面仍有持续动效（纯装饰，实现见 globals.css） */}
      {streaming && (
        <span
          aria-hidden
          data-testid="thinking-glow"
          className="thinking-glow rounded-2xl"
        />
      )}
      {/* 头部始终可点：展开/折叠双向切换（修复展开后无法再次折叠）。 */}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        data-testid={collapsed ? "thinking-chip" : "thinking-toggle"}
        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium text-steel"
      >
        <motion.span
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-text"
          aria-hidden
          animate={streaming ? { opacity: [1, 0.3, 1] } : { opacity: 1 }}
          transition={
            streaming
              ? { repeat: Infinity, duration: 1.2, ease: "easeInOut" }
              : { duration: 0 }
          }
        />
        <span className="flex-1">
          {streaming ? (
            // 思考进行中：标签扫光（steel 基色，保持思考层的克制；done 后回落普通文字）
            <ShinyText
              text="正在思考"
              baseColor="var(--color-steel)"
              sheenColor="#c2c6ce"
              speed={2.5}
            />
          ) : collapsed ? (
            collapsedLabel
          ) : (
            "思考过程"
          )}
        </span>
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          className="h-4 w-4 shrink-0 transition-transform duration-200 ease-out"
          style={{ transform: expanded ? "rotate(180deg)" : "rotate(0deg)" }}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>

      {/* 折叠用纯 CSS grid（0fr↔1fr）过渡：浏览器原生处理，不做 JS 布局测量，
          长文本展开/折叠也不卡顿；流式增高时为 1fr 自然撑开，无 layout 投影挤压。 */}
      <div
        className="grid transition-[grid-template-rows] duration-200 ease-out"
        style={{ gridTemplateRows: expanded ? "1fr" : "0fr" }}
      >
        <div className="overflow-hidden">
          <div className="px-4 pb-4">
            {skills && <SkillChips items={skills} />}
            <div
              data-testid="thinking-body"
              aria-live="polite"
              className="text-sm leading-relaxed text-charcoal"
            >
              <StreamingMarkdown text={text} streaming={streaming} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
