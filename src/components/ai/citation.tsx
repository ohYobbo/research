"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { DUR, EASE_OUT_STRONG } from "@/lib/motion";
import { ExternalLink, FileText, X } from "lucide-react";
import type { SourceRef } from "@/lib/ai/types";

/**
 * 正文引用（[n]）的 rehype 转换与渲染。
 *
 * 后端要求模型在引用网页信息处产出 [n]（n 为来源全局编号）。这里在 streamdown
 * 的 HAST 阶段把命中已知编号的 [n] 文本替换成 <sup> 元素，再由 components.sup
 * 渲染成一个内联「网站来源标签」（展示来源域名），点击直接在新标签打开来源 url。
 * 放在 HAST 阶段而非纯文本替换，是为了跳过 code/pre 子树，避免误伤 arr[1] 这类
 * 代码里的方括号。
 */

type HastNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

// 这些子树内的 [n] 不当作引用（代码/预格式化文本里的方括号是字面量）
const SKIP_TAGS = new Set(["code", "pre"]);

/** rehype 插件工厂：把文本里命中 validIndices 的 [n] 替换为 <sup>n</sup>。 */
export function makeCitationRehype(validIndices: Set<number>) {
  function splitText(value: string): HastNode[] | null {
    const re = /\[(\d+)\]/g;
    const nodes: HastNode[] = [];
    let last = 0;
    let changed = false;
    let m: RegExpExecArray | null;
    while ((m = re.exec(value)) !== null) {
      const n = Number(m[1]);
      if (!validIndices.has(n)) continue; // 未知编号保留为文本，不前移 last
      changed = true;
      if (m.index > last) {
        nodes.push({ type: "text", value: value.slice(last, m.index) });
      }
      nodes.push({
        type: "element",
        tagName: "sup",
        properties: {},
        children: [{ type: "text", value: String(n) }],
      });
      last = m.index + m[0].length;
    }
    if (!changed) return null;
    if (last < value.length) {
      nodes.push({ type: "text", value: value.slice(last) });
    }
    return nodes;
  }

  function walk(node: HastNode): void {
    if (!node.children) return;
    const out: HastNode[] = [];
    for (const child of node.children) {
      if (
        child.type === "element" &&
        child.tagName &&
        SKIP_TAGS.has(child.tagName)
      ) {
        out.push(child);
        continue;
      }
      if (
        child.type === "text" &&
        typeof child.value === "string" &&
        child.value.includes("[")
      ) {
        const split = splitText(child.value);
        if (split) out.push(...split);
        else out.push(child);
        continue;
      }
      walk(child);
      out.push(child);
    }
    node.children = out;
  }

  return () => (tree: HastNode) => walk(tree);
}

function flattenText(children: ReactNode): string {
  if (children == null) return "";
  if (typeof children === "string" || typeof children === "number") {
    return String(children);
  }
  if (Array.isArray(children)) return children.map(flattenText).join("");
  return "";
}

/** 取 url 主机名并去掉 www. 前缀；非法 url 回落原文，避免 new URL 抛错。 */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

// 内联来源标签共用样式（web 链接 / doc 标签一致的外观）
const CITE_CLASS =
  "mx-0.5 inline-flex items-center gap-0.5 rounded border border-hairline px-1 align-middle text-[0.78em] leading-none text-steel no-underline transition-colors hover:border-steel hover:bg-surface hover:text-ink";

/**
 * 文档引用：与 web 来源标签同一外观（CITE_CLASS），但作为按钮——点击弹出只读弹窗，
 * 直接查看被引用片段的内容（title / 章节 / content）。
 */
function DocCitation({ label, src }: { label: string; src: SourceRef }) {
  const [open, setOpen] = useState(false);
  const tip = src.section ? `${src.title} · ${src.section}` : src.title;
  return (
    <>
      <button
        type="button"
        data-testid={`citation-${label}`}
        title={tip}
        onClick={() => setOpen(true)}
        className={CITE_CLASS}
      >
        {src.title}
        <FileText aria-hidden className="h-2.5 w-2.5 shrink-0" />
      </button>
      <DocCitationModal open={open} onClose={() => setOpen(false)} src={src} />
    </>
  );
}

/** 文档片段内容弹窗：Portal + 遮罩，Esc / 点遮罩关闭，内容区可滚动（沿用项目弹窗风格）。 */
function DocCitationModal({
  open,
  onClose,
  src,
}: {
  open: boolean;
  onClose: () => void;
  src: SourceRef;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: DUR.overlayOut } }}
          transition={{ duration: DUR.backdrop }}
        >
          <div
            className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            onClick={onClose}
            aria-hidden
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={src.title}
            className="relative flex max-h-[80vh] w-full max-w-lg flex-col rounded-2xl border border-hairline bg-canvas p-5 shadow-xl"
            initial={{ opacity: 0, transform: "translateY(8px) scale(0.96)" }}
            animate={{ opacity: 1, transform: "translateY(0px) scale(1)" }}
            exit={{
              opacity: 0,
              transform: "translateY(8px) scale(0.96)",
              transition: { duration: DUR.overlayOut, ease: EASE_OUT_STRONG },
            }}
            transition={{ duration: DUR.overlayIn, ease: EASE_OUT_STRONG }}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="flex items-center gap-1.5 text-base font-semibold text-ink">
                  <FileText size={15} className="shrink-0 text-steel" />
                  <span className="truncate">{src.title}</span>
                </h2>
                {src.section && (
                  <p className="mt-1 text-xs text-steel">{src.section}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭"
                className="pressable hit-44 relative flex size-7 shrink-0 items-center justify-center rounded-md text-steel transition-colors hover:bg-surface hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>
            <div className="mt-4 min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-charcoal">
              {src.content || "（该来源未携带内容）"}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/**
 * components.sup 渲染器工厂：把插件产出的 <sup>n</sup> 按编号查到来源，渲染成内联来源标签。
 * - web 来源：展示域名 + 外链图标，点击在新标签打开 url；
 * - doc 来源：与 web 同一外观（CITE_CLASS）+ 文档图标，点击弹窗查看片段内容。
 * 查不到来源或非纯数字时回落为普通 <sup>（理论上不会发生，因 rehype 只对已知编号转换）。
 */
export function makeCitationComponent(byIndex: Map<number, SourceRef>) {
  return function CitationLabel({ children }: { children?: ReactNode }) {
    const label = flattenText(children);
    const src = /^\d+$/.test(label) ? byIndex.get(Number(label)) : undefined;
    if (!src) return <sup>{children}</sup>;

    if (src.kind === "doc") {
      return <DocCitation label={label} src={src} />;
    }

    // web 来源（url 缺失时回落为普通 <sup>，保证类型安全）
    if (!src.url) return <sup>{children}</sup>;
    return (
      <a
        data-testid={`citation-${label}`}
        href={src.url}
        target="_blank"
        rel="noopener noreferrer"
        title={src.title}
        className={CITE_CLASS}
      >
        {hostOf(src.url)}
        <ExternalLink aria-hidden className="h-2.5 w-2.5 shrink-0" />
      </a>
    );
  };
}
