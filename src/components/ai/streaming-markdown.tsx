"use client";

import "katex/dist/katex.min.css";
import { useMemo } from "react";
import { Streamdown } from "streamdown";
import { code } from "@streamdown/code";
import { createMathPlugin } from "@streamdown/math";
import remarkGfm from "remark-gfm";
import type { SourceRef } from "@/lib/ai/types";
import { useTypewriter } from "./use-typewriter";
import { makeCitationRehype, makeCitationComponent } from "./citation";
import { remarkSoftBreak } from "./remark-soft-break";
import { remarkCodeMeta } from "./remark-code-meta";

export interface StreamingMarkdownProps {
  text: string;
  streaming: boolean;
  /** 联网作答的引用来源；提供后正文中命中编号的 [n] 会渲染成内联网站来源标签（直跳 url） */
  sources?: SourceRef[];
}

// 开启单美元行内公式（$...$）：默认关闭，但 AI 回答常用 $...$ 写行内公式。
const math = createMathPlugin({ singleDollarTextMath: true });
const plugins = { code, math };

// 一旦传 remarkPlugins，Streamdown 会**整体替换**它自带的默认列表（默认是
// [remark-gfm, codeMeta] 两个），所以这里显式补回二者，再加上我们的 remarkSoftBreak：
//   - remarkGfm：保住表格/删除线等 GFM 语法；
//   - remarkCodeMeta：保住代码围栏 meta→metastring（startLine=/noLineNumbers 等），补回默认里的 codeMeta；
//   - remarkSoftBreak：段落内单换行转 <br>，修复「参考来源」逐条被软换行吞成空格、全挤在一段。
// 即最终列表 === Streamdown 默认集 + 软换行，不削减任何默认能力。
// 模块级常量：引用稳定，避免每次渲染都 new 数组、令 Streamdown 丢失流式 memo 反复重解析。
const remarkPlugins = [remarkGfm, remarkCodeMeta, remarkSoftBreak];

export function StreamingMarkdown({
  text,
  streaming,
  sources,
}: StreamingMarkdownProps) {
  const revealed = useTypewriter(text, streaming);
  const hasCites = !!sources && sources.length > 0;

  // 仅在有来源时启用引用转换，无来源时行为与改造前完全一致（不挂额外插件/组件）
  const byIndex = useMemo(
    () => new Map((sources ?? []).map((s) => [s.index, s])),
    [sources],
  );
  const rehypePlugins = useMemo(
    () => (hasCites ? [makeCitationRehype(new Set(byIndex.keys()))] : undefined),
    [hasCites, byIndex],
  );
  const components = useMemo(
    () => (hasCites ? { sup: makeCitationComponent(byIndex) } : undefined),
    [hasCites, byIndex],
  );

  return (
    <div data-testid="streaming-markdown" className="w-full">
      <Streamdown
        plugins={plugins}
        isAnimating={streaming}
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={components}
      >
        {revealed}
      </Streamdown>
    </div>
  );
}
