import { describe, it, expect } from "vitest";
import type { Root } from "mdast";
import { remarkSoftBreak } from "./remark-soft-break";

/** 构造一个只含单段落、段落里一个 text 节点的最小 mdast 树 */
function paragraph(value: string): Root {
  return {
    type: "root",
    children: [{ type: "paragraph", children: [{ type: "text", value }] }],
  };
}

function runTypes(tree: Root): string[] {
  remarkSoftBreak()(tree);
  const p = tree.children[0];
  if (p.type !== "paragraph") throw new Error("expected paragraph");
  return p.children.map((c) => c.type);
}

describe("remarkSoftBreak", () => {
  it("把段落内单换行拆成 break 节点（参考来源逐行的核心场景）", () => {
    const tree = paragraph("来源一\n来源二\n来源三");
    expect(runTypes(tree)).toEqual([
      "text",
      "break",
      "text",
      "break",
      "text",
    ]);
    const p = tree.children[0];
    if (p.type !== "paragraph") throw new Error("expected paragraph");
    const texts = p.children
      .filter((c) => c.type === "text")
      .map((c) => (c.type === "text" ? c.value : ""));
    expect(texts).toEqual(["来源一", "来源二", "来源三"]);
  });

  it("无换行的文本保持不变", () => {
    const tree = paragraph("单行文本");
    expect(runTypes(tree)).toEqual(["text"]);
  });

  it("兼容 \\r\\n", () => {
    const tree = paragraph("a\r\nb");
    expect(runTypes(tree)).toEqual(["text", "break", "text"]);
  });

  it("多个 text 节点各自处理，不串扰", () => {
    const tree: Root = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            { type: "text", value: "x\ny" },
            { type: "strong", children: [{ type: "text", value: "粗体" }] },
            { type: "text", value: "z\nw" },
          ],
        },
      ],
    };
    remarkSoftBreak()(tree);
    const p = tree.children[0];
    if (p.type !== "paragraph") throw new Error("expected paragraph");
    expect(p.children.map((c) => c.type)).toEqual([
      "text",
      "break",
      "text",
      "strong",
      "text",
      "break",
      "text",
    ]);
  });
});
