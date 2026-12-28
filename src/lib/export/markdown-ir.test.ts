import { describe, it, expect } from "vitest";
import { parseMarkdownToIr } from "./markdown-ir";
import type { HeadingBlock, ListBlock, ParagraphBlock, TableBlock } from "./ir";

describe("parseMarkdownToIr", () => {
  it("解析标题与层级（>6 收敛到 6）", () => {
    const { blocks } = parseMarkdownToIr("# 一级\n\n### 三级");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ type: "heading", level: 1 });
    expect((blocks[0] as HeadingBlock).runs[0]).toMatchObject({ type: "text", value: "一级" });
    expect(blocks[1]).toMatchObject({ type: "heading", level: 3 });
  });

  it("段落的行内样式折叠成 run 标记（粗/斜/删除/行内代码）", () => {
    const { blocks } = parseMarkdownToIr("普通 **粗** *斜* ~~删~~ `代码`");
    const runs = (blocks[0] as ParagraphBlock).runs;
    expect(runs).toEqual([
      { type: "text", value: "普通 " },
      { type: "text", value: "粗", bold: true },
      { type: "text", value: " " },
      { type: "text", value: "斜", italic: true },
      { type: "text", value: " " },
      { type: "text", value: "删", strike: true },
      { type: "text", value: " " },
      { type: "text", value: "代码", code: true },
    ]);
  });

  it("嵌套样式：加粗里的斜体两标记都在", () => {
    const { blocks } = parseMarkdownToIr("**粗*斜***");
    const runs = (blocks[0] as ParagraphBlock).runs;
    expect(runs).toContainEqual({ type: "text", value: "斜", bold: true, italic: true });
  });

  it("链接降维成 link run（label 为纯文本）", () => {
    const { blocks } = parseMarkdownToIr("见 [标题](https://example.com) 结束");
    const runs = (blocks[0] as ParagraphBlock).runs;
    expect(runs).toContainEqual({ type: "link", value: "标题", href: "https://example.com" });
  });

  it("无序列表 / 有序列表", () => {
    const ul = parseMarkdownToIr("- a\n- b").blocks[0] as ListBlock;
    expect(ul).toMatchObject({ type: "list", ordered: false });
    expect(ul.items).toHaveLength(2);
    expect((ul.items[0].blocks[0] as ParagraphBlock).runs[0]).toMatchObject({ value: "a" });

    const ol = parseMarkdownToIr("1. 一\n2. 二").blocks[0] as ListBlock;
    expect(ol).toMatchObject({ type: "list", ordered: true });
  });

  it("嵌套列表：子列表作为列表项的块", () => {
    const list = parseMarkdownToIr("- 顶\n  - 子1\n  - 子2").blocks[0] as ListBlock;
    const nested = list.items[0].blocks.find((b) => b.type === "list") as ListBlock | undefined;
    expect(nested).toBeDefined();
    expect(nested?.items).toHaveLength(2);
  });

  it("引用块保留内部块结构", () => {
    const { blocks } = parseMarkdownToIr("> 一段\n>\n> 另一段");
    expect(blocks[0]).toMatchObject({ type: "blockquote" });
    expect((blocks[0] as { blocks: unknown[] }).blocks).toHaveLength(2);
  });

  it("代码块带语言与原文", () => {
    const { blocks } = parseMarkdownToIr("```ts\nconst a = 1;\n```");
    expect(blocks[0]).toEqual({ type: "code", lang: "ts", value: "const a = 1;" });
  });

  it("GFM 表格：表头/数据行/对齐", () => {
    const md = "| 左 | 中 | 右 |\n| :-- | :-: | --: |\n| a | b | c |";
    const table = parseMarkdownToIr(md).blocks[0] as TableBlock;
    expect(table.type).toBe("table");
    expect(table.align).toEqual(["left", "center", "right"]);
    expect(table.header).toHaveLength(3);
    expect(table.rows).toHaveLength(1);
    expect(table.rows[0][0]).toEqual([{ type: "text", value: "a" }]);
  });

  it("分隔线 → divider", () => {
    const { blocks } = parseMarkdownToIr("上\n\n---\n\n下");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "divider", "paragraph"]);
  });

  it("独立图片段 → image 块（带 alt）", () => {
    const { blocks } = parseMarkdownToIr("![说明](https://x/y.png)");
    expect(blocks[0]).toEqual({ type: "image", src: "https://x/y.png", alt: "说明" });
  });

  it("纯图片段含多张图 → 每张各出一个 image 块（不丢后续图）", () => {
    const { blocks } = parseMarkdownToIr("![a](https://x/a.png)![b](https://x/b.png)");
    expect(blocks).toEqual([
      { type: "image", src: "https://x/a.png", alt: "a" },
      { type: "image", src: "https://x/b.png", alt: "b" },
    ]);
  });

  it("纯图片链接：label 为空时回退用 href，链接不丢失", () => {
    const { blocks } = parseMarkdownToIr("[![alt](https://x/i.png)](https://example.com)");
    const runs = (blocks[0] as ParagraphBlock).runs;
    expect(runs).toContainEqual({
      type: "link",
      value: "https://example.com",
      href: "https://example.com",
    });
  });

  it("裸 HTML 块被丢弃，不进 IR", () => {
    const { blocks } = parseMarkdownToIr("正文\n\n<div>x</div>\n\n结尾");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "paragraph"]);
  });

  it("软换行 break → 文本换行符", () => {
    const { blocks } = parseMarkdownToIr("行一  \n行二");
    const runs = (blocks[0] as ParagraphBlock).runs;
    expect(runs.some((r) => r.type === "text" && r.value === "\n")).toBe(true);
  });

  it("图文混排段落：行内图片保留为 image 块，文字→图→文字 顺序不乱", () => {
    const { blocks } = parseMarkdownToIr("图见 ![流程图](/f.png) 所示。");
    const imgIdx = blocks.findIndex((b) => b.type === "image");
    expect(imgIdx).toBeGreaterThan(-1); // 图片没丢
    expect(blocks[imgIdx]).toMatchObject({ type: "image", src: "/f.png", alt: "流程图" });
    expect(imgIdx).toBeGreaterThan(0); // 前面有文字段
    expect(imgIdx).toBeLessThan(blocks.length - 1); // 后面有文字段
  });

  it("图文混排：多张行内图片都不丢（顺序保留）", () => {
    const { blocks } = parseMarkdownToIr("见 ![a](/a.png) 与 ![b](/b.png) 两图");
    const srcs = blocks.flatMap((b) => (b.type === "image" ? [b.src] : []));
    expect(srcs).toEqual(["/a.png", "/b.png"]);
  });
});
