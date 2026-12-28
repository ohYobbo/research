import { describe, it, expect } from "vitest";
import { parseMarkdownToIr } from "./markdown-ir";
import { collectCitedIndices, knownIndices, weaveCitations } from "./citations";
import type { IrDocument, ParagraphBlock } from "./ir";

function para(md: string): IrDocument {
  return parseMarkdownToIr(md);
}
function runsOf(doc: IrDocument): ParagraphBlock["runs"] {
  return (doc.blocks[0] as ParagraphBlock).runs;
}

describe("weaveCitations", () => {
  it("命中已知编号 → 拆成 citation run", () => {
    const woven = weaveCitations(para("结论[1]成立"), new Set([1]));
    expect(runsOf(woven)).toEqual([
      { type: "text", value: "结论" },
      { type: "citation", index: 1 },
      { type: "text", value: "成立" },
    ]);
  });

  it("相邻多个引用", () => {
    const woven = weaveCitations(para("见[1][2]"), new Set([1, 2]));
    expect(runsOf(woven)).toEqual([
      { type: "text", value: "见" },
      { type: "citation", index: 1 },
      { type: "citation", index: 2 },
    ]);
  });

  it("未知编号原样保留为文本，不拆", () => {
    const woven = weaveCitations(para("见[9]处"), new Set([1]));
    expect(runsOf(woven)).toEqual([{ type: "text", value: "见[9]处" }]);
  });

  it("已知与未知混排：只切已知，未知留在文本里", () => {
    const woven = weaveCitations(para("a[1]b[9]c[2]d"), new Set([1, 2]));
    expect(runsOf(woven)).toEqual([
      { type: "text", value: "a" },
      { type: "citation", index: 1 },
      { type: "text", value: "b[9]c" },
      { type: "citation", index: 2 },
      { type: "text", value: "d" },
    ]);
  });

  it("跳过行内代码 run（arr[1] 不被误当引用）", () => {
    const woven = weaveCitations(para("`arr[1]` 是索引"), new Set([1]));
    const runs = runsOf(woven);
    expect(runs[0]).toEqual({ type: "text", value: "arr[1]", code: true });
    expect(runs.some((r) => r.type === "citation")).toBe(false);
  });

  it("保留原文本的样式标记（加粗段里的引用）", () => {
    const woven = weaveCitations(para("**结论[1]**"), new Set([1]));
    expect(runsOf(woven)).toEqual([
      { type: "text", value: "结论", bold: true },
      { type: "citation", index: 1 },
    ]);
  });

  it("编织标题 / 列表项 / 表格单元格里的引用", () => {
    const heading = weaveCitations(para("# 标题[1]"), new Set([1]));
    expect((heading.blocks[0] as { runs: unknown[] }).runs).toContainEqual({
      type: "citation",
      index: 1,
    });

    const list = weaveCitations(para("- 项[2]"), new Set([2]));
    const cited = collectCitedIndices(list);
    expect(cited.has(2)).toBe(true);

    const table = weaveCitations(para("| 头 |\n| -- |\n| 值[3] |"), new Set([3]));
    expect(collectCitedIndices(table).has(3)).toBe(true);
  });

  it("空来源集合 → 恒等返回，不改动", () => {
    const doc = para("结论[1]成立");
    expect(weaveCitations(doc, new Set())).toBe(doc);
  });

  it("knownIndices 从来源列表取编号；undefined 安全", () => {
    expect(knownIndices([{ index: 1, title: "a" }, { index: 3, title: "b" }])).toEqual(
      new Set([1, 3]),
    );
    expect(knownIndices(undefined)).toEqual(new Set());
  });

  it("collectCitedIndices 汇总实际引用到的编号", () => {
    const woven = weaveCitations(para("a[1] b[2] c[1]"), new Set([1, 2]));
    expect(collectCitedIndices(woven)).toEqual(new Set([1, 2]));
  });
});
