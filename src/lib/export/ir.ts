/**
 * 导出功能的中间表示（IR）：markdown → IR → 渲染器。
 *
 * 与具体渲染器解耦：`markdown-ir` 解析产出纯文本 run 的 IR（不含引用语义）；
 * `citations` 再把正文里的 `[n]` 拆成 citation run。渲染器（一期 PDF、二期 PPT）
 * 只消费 IR，不直接碰 markdown。
 */

export type Align = "left" | "center" | "right";

/** 普通文本 run，携带行内样式标记 */
export interface TextRun {
  type: "text";
  value: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  /** 行内代码 `code`；引用编织时不拆此类 run，避免误伤 arr[1] */
  code?: boolean;
}

/** 链接 run（label + href） */
export interface LinkRun {
  type: "link";
  value: string;
  href: string;
  bold?: boolean;
  italic?: boolean;
}

/** 引用 run：正文 `[n]` 命中已知来源编号后由 citations 生成 */
export interface CitationRun {
  type: "citation";
  index: number;
}

export type InlineRun = TextRun | LinkRun | CitationRun;

export interface HeadingBlock {
  type: "heading";
  level: 1 | 2 | 3 | 4 | 5 | 6;
  runs: InlineRun[];
}
export interface ParagraphBlock {
  type: "paragraph";
  runs: InlineRun[];
}
export interface ListItem {
  blocks: IrBlock[];
}
export interface ListBlock {
  type: "list";
  ordered: boolean;
  items: ListItem[];
}
export interface QuoteBlock {
  type: "blockquote";
  blocks: IrBlock[];
}
export interface CodeBlock {
  type: "code";
  lang?: string;
  value: string;
}
export interface TableBlock {
  type: "table";
  /** 每列对齐；null=未指定 */
  align: (Align | null)[];
  /** 表头行：每格是一串 inline runs */
  header: InlineRun[][];
  /** 数据行：行 → 格 → runs */
  rows: InlineRun[][][];
}
export interface DividerBlock {
  type: "divider";
}
export interface ImageBlock {
  type: "image";
  src: string;
  alt?: string;
}

export type IrBlock =
  | HeadingBlock
  | ParagraphBlock
  | ListBlock
  | QuoteBlock
  | CodeBlock
  | TableBlock
  | DividerBlock
  | ImageBlock;

export interface IrDocument {
  blocks: IrBlock[];
}
