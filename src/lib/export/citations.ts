/**
 * 引用编织：把 IR 正文文本里的 `[n]` 锚点，在 n 命中已知来源编号时拆成 citation run。
 *
 * 镜像前端 citation.tsx 语义：
 * - 只处理普通文本 run，**跳过行内代码 run**（避免把 `arr[1]` 里的 `[1]` 误当引用）；
 * - 未命中已知编号的 `[n]` 原样保留为文本；
 * - 拆分时保留原文本 run 的 bold/italic/strike 标记。
 */
import type { IrBlock, IrDocument, InlineRun, TextRun } from "./ir";
import type { SourceRef } from "@/lib/ai/types";

/** 从来源列表取已知编号集合 */
export function knownIndices(sources: SourceRef[] | undefined): Set<number> {
  return new Set((sources ?? []).map((s) => s.index));
}

/** 把 IR 里所有正文文本的 `[n]`（n 已知）编织成 citation run */
export function weaveCitations(doc: IrDocument, known: Set<number>): IrDocument {
  if (known.size === 0) return doc;
  return { blocks: doc.blocks.map((b) => weaveBlock(b, known)) };
}

/** 收集 IR 中实际被引用到的来源编号（供"只列被引用来源"等场景） */
export function collectCitedIndices(doc: IrDocument): Set<number> {
  const cited = new Set<number>();
  const visitRuns = (runs: InlineRun[]) => {
    for (const r of runs) if (r.type === "citation") cited.add(r.index);
  };
  const visitBlock = (b: IrBlock) => {
    switch (b.type) {
      case "heading":
      case "paragraph":
        visitRuns(b.runs);
        break;
      case "list":
        b.items.forEach((it) => it.blocks.forEach(visitBlock));
        break;
      case "blockquote":
        b.blocks.forEach(visitBlock);
        break;
      case "table":
        b.header.forEach(visitRuns);
        b.rows.forEach((row) => row.forEach(visitRuns));
        break;
      default:
        break;
    }
  };
  doc.blocks.forEach(visitBlock);
  return cited;
}

function weaveBlock(block: IrBlock, known: Set<number>): IrBlock {
  switch (block.type) {
    case "heading":
      return { ...block, runs: weaveInline(block.runs, known) };
    case "paragraph":
      return { ...block, runs: weaveInline(block.runs, known) };
    case "list":
      return {
        ...block,
        items: block.items.map((it) => ({ blocks: it.blocks.map((b) => weaveBlock(b, known)) })),
      };
    case "blockquote":
      return { ...block, blocks: block.blocks.map((b) => weaveBlock(b, known)) };
    case "table":
      return {
        ...block,
        header: block.header.map((cell) => weaveInline(cell, known)),
        rows: block.rows.map((row) => row.map((cell) => weaveInline(cell, known))),
      };
    default:
      // code / divider / image：无正文文本可编织
      return block;
  }
}

function weaveInline(runs: InlineRun[], known: Set<number>): InlineRun[] {
  return runs.flatMap((r) =>
    r.type === "text" && !r.code ? splitTextRunCitations(r, known) : [r],
  );
}

const CITE_RE = /\[(\d+)\]/g;

function splitTextRunCitations(run: TextRun, known: Set<number>): InlineRun[] {
  const flags = pickFlags(run);
  const out: InlineRun[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  CITE_RE.lastIndex = 0;
  while ((m = CITE_RE.exec(run.value)) !== null) {
    const idx = Number(m[1]);
    if (!known.has(idx)) continue; // 未知编号：不切，留在文本里
    if (m.index > last) out.push({ type: "text", value: run.value.slice(last, m.index), ...flags });
    out.push({ type: "citation", index: idx });
    last = m.index + m[0].length;
  }
  if (last === 0) return [run]; // 未命中任何已知引用：原样返回
  if (last < run.value.length) out.push({ type: "text", value: run.value.slice(last), ...flags });
  return out;
}

function pickFlags(run: TextRun): Partial<Pick<TextRun, "bold" | "italic" | "strike">> {
  const f: Partial<Pick<TextRun, "bold" | "italic" | "strike">> = {};
  if (run.bold) f.bold = true;
  if (run.italic) f.italic = true;
  if (run.strike) f.strike = true;
  return f;
}
