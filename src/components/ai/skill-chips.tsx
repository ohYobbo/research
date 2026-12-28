"use client";

import {
  Globe,
  Sparkles,
  CornerDownRight,
  FileText,
  Check,
  TriangleAlert,
} from "lucide-react";
import type { SkillState } from "@/lib/skills/types";

export interface SkillChipsProps {
  items: SkillState[];
}

const ICON_CLASS = "h-3.5 w-3.5 shrink-0";

/**
 * 类型图标：技能 skill / 联网 search / 补充材料 reference 各一枚矢量图标。
 * 用 Lucide（与项目内联 SVG 同为 stroke 风格），继承 currentColor。
 * data-icon 供测试与样式定位；图标本身装饰性，aria-hidden（类型已由 data-kind 表达）。
 */
function TypeIcon({ kind }: { kind: SkillState["kind"] }) {
  if (kind === "search")
    return <Globe data-icon="search" aria-hidden className={ICON_CLASS} />;
  if (kind === "knowledge")
    return <FileText data-icon="knowledge" aria-hidden className={ICON_CLASS} />;
  if (kind === "reference")
    return (
      <CornerDownRight
        data-icon="reference"
        aria-hidden
        className={ICON_CLASS}
      />
    );
  return <Sparkles data-icon="skill" aria-hidden className={ICON_CLASS} />;
}

/**
 * 状态图标：loaded→对勾、error→警告三角。
 * loading 不渲染图标——沿用 chip 的 animate-pulse 表达「加载中」，
 * 不引入旋转 spinner（transform 动画会在流式高频重渲染下产生亚像素抖动）。
 */
function StatusIcon({ status }: { status: SkillState["status"] }) {
  if (status === "loaded")
    return <Check data-icon="loaded" aria-hidden className={ICON_CLASS} />;
  if (status === "error")
    return (
      <TriangleAlert data-icon="error" aria-hidden className={ICON_CLASS} />
    );
  return null;
}

/**
 * skill 加载状态胶囊行：loading 用纯 CSS animate-pulse（不随 React 重渲染重启），
 * loaded 默认、error 红边 + title。
 * 类型与状态均以矢量图标呈现；不使用 motion / transform——回答流式期间父组件高频
 * 重渲染时，残留的 translateY(0) 会在 inline-flex 上产生亚像素抖动，去掉即根除上下抖动。
 * items 为空时返回 null（容器不渲染，避免占位空行）。
 */
export function SkillChips({ items }: SkillChipsProps) {
  if (items.length === 0) return null;
  return (
    <div data-testid="skill-chips" className="flex flex-wrap gap-1.5 pb-2">
      {items.map((s) => {
        const isError = s.status === "error";
        const isLoading = s.status === "loading";
        const isReference = s.kind === "reference";
        const isSearch = s.kind === "search";
        // search/knowledge 的 name 是 query，过长截断（完整内容放 title）
        const isQuery = isSearch || s.kind === "knowledge";
        // reference 的 name 形如 "<skill>/references/xxx.md"，展示时去掉 skill 前缀更清爽。
        let label = s.name;
        if (isReference && s.name.includes("/")) {
          label = s.name.slice(s.name.indexOf("/") + 1);
        } else if (isQuery && s.name.length > 24) {
          label = `${s.name.slice(0, 24)}…`;
        }
        return (
          <span
            key={s.name}
            data-testid={`skill-chip-${s.name}`}
            data-kind={s.kind ?? "skill"}
            role="status"
            aria-busy={isLoading}
            // search/knowledge 无 error 时把完整 query 放进 title，便于 hover 查看
            title={s.error ?? (isQuery ? s.name : undefined)}
            className={[
              "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs",
              isLoading ? "animate-pulse" : "",
              // reference 用虚线边表示「不是交付物本体」
              isReference ? "border-dashed" : "",
              isError
                ? "border-danger text-danger"
                : "border-hairline text-steel",
            ].join(" ")}
          >
            <TypeIcon kind={s.kind} />
            <span>{label}</span>
            <StatusIcon status={s.status} />
          </span>
        );
      })}
    </div>
  );
}
