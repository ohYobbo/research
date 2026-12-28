/**
 * markdown → IR。用 unified + remark-parse + remark-gfm 解析成 mdast，
 * 再降维成导出 IR（与前端 streamdown 的 GFM 语义对齐：表格、删除线等）。
 *
 * 注意：只 `.parse()` 不 `.run()` —— remark-gfm 的表格/删除线/自动链接都是解析期扩展，
 * parse 阶段即生效，无需 transformer。数学（$...$）本期按原文文本保留，不做排版。
 */
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import type { PhrasingContent, Root, RootContent } from "mdast";
import type { Align, InlineRun, IrBlock, IrDocument, ListItem, TextRun } from "./ir";

interface InlineCtx {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
}

const processor = unified().use(remarkParse).use(remarkGfm);

/** markdown 源码 → IR 文档 */
export function parseMarkdownToIr(markdown: string): IrDocument {
  const tree = processor.parse(markdown) as Root;
  const blocks: IrBlock[] = [];
  for (const node of tree.children) {
    for (const b of blockFromNode(node)) blocks.push(b);
  }
  return { blocks };
}

/** 一个 mdast 块节点 → 0..n 个 IR 块（不支持的节点返回空，被丢弃） */
function blockFromNode(node: RootContent): IrBlock[] {
  switch (node.type) {
    case "heading": {
      const level = Math.min(6, Math.max(1, node.depth)) as 1 | 2 | 3 | 4 | 5 | 6;
      return [{ type: "heading", level, runs: inlineFromNodes(node.children) }];
    }
    case "paragraph": {
      // 段落里没有图片：常规行内降维。
      if (!node.children.some((c) => c.type === "image")) {
        const runs = inlineFromNodes(node.children);
        return runs.length > 0 ? [{ type: "paragraph", runs }] : [];
      }
      // 含图片：按文档顺序拆成「段落块 / image 块」交替，保证行内图片不丢、顺序不乱。
      // IR 无行内 image run，故图片一律作块级 image。纯图片段亦走此路——图片间的空白经
      // flush 的"有实质内容"判据滤掉，仍是每张图各一块、无空段（不回归旧 imageOnly 行为）。
      const out: IrBlock[] = [];
      let buf: PhrasingContent[] = [];
      const flush = () => {
        const runs = inlineFromNodes(buf);
        if (runs.some((r) => r.type !== "text" || r.value.trim() !== "")) {
          out.push({ type: "paragraph", runs });
        }
        buf = [];
      };
      for (const c of node.children) {
        if (c.type === "image") {
          flush();
          out.push({ type: "image", src: c.url, ...(c.alt ? { alt: c.alt } : {}) });
        } else {
          buf.push(c);
        }
      }
      flush();
      return out;
    }
    case "list": {
      const items: ListItem[] = node.children.map((li) => ({
        blocks: li.children.flatMap(blockFromNode),
      }));
      return [{ type: "list", ordered: Boolean(node.ordered), items }];
    }
    case "blockquote":
      return [{ type: "blockquote", blocks: node.children.flatMap(blockFromNode) }];
    case "code":
      return [{ type: "code", ...(node.lang ? { lang: node.lang } : {}), value: node.value }];
    case "table": {
      const align: (Align | null)[] = (node.align ?? []).map((a) =>
        a === "left" || a === "right" || a === "center" ? a : null,
      );
      const rows = node.children.map((row) =>
        row.children.map((cell) => inlineFromNodes(cell.children)),
      );
      const [header = [], ...body] = rows;
      return [{ type: "table", align, header, rows: body }];
    }
    case "thematicBreak":
      return [{ type: "divider" }];
    case "image":
      return [{ type: "image", src: node.url, ...(node.alt ? { alt: node.alt } : {}) }];
    default:
      // html / yaml / footnoteDefinition 等：本期丢弃
      return [];
  }
}

/** mdast 行内节点序列 → InlineRun[]（把 strong/em/del 折叠成 run 上的标记） */
function inlineFromNodes(nodes: PhrasingContent[], ctx: InlineCtx = {}): InlineRun[] {
  const out: InlineRun[] = [];
  for (const n of nodes) {
    switch (n.type) {
      case "text":
        pushText(out, n.value, ctx);
        break;
      case "strong":
        out.push(...inlineFromNodes(n.children, { ...ctx, bold: true }));
        break;
      case "emphasis":
        out.push(...inlineFromNodes(n.children, { ...ctx, italic: true }));
        break;
      case "delete":
        out.push(...inlineFromNodes(n.children, { ...ctx, strike: true }));
        break;
      case "inlineCode":
        out.push(textRun(n.value, ctx, true));
        break;
      case "break":
        pushText(out, "\n", ctx);
        break;
      case "link": {
        // 纯图片链接 `[![alt](img)](url)` 的可见文本为空——此时回退用 href 作 label，
        // 否则整条链接（含可点击 URL）会被静默丢弃。href 也空才真正跳过。
        const label = phrasingToPlainText(n.children) || n.url;
        if (label) {
          out.push({
            type: "link",
            value: label,
            href: n.url,
            ...(ctx.bold ? { bold: true } : {}),
            ...(ctx.italic ? { italic: true } : {}),
          });
        }
        break;
      }
      // image（行内）/ html / footnoteReference 等：忽略
      default:
        break;
    }
  }
  return out;
}

function textRun(value: string, ctx: InlineCtx, code = false): TextRun {
  const run: TextRun = { type: "text", value };
  if (ctx.bold) run.bold = true;
  if (ctx.italic) run.italic = true;
  if (ctx.strike) run.strike = true;
  if (code) run.code = true;
  return run;
}

function pushText(out: InlineRun[], value: string, ctx: InlineCtx): void {
  if (value === "") return;
  out.push(textRun(value, ctx));
}

/** 取 phrasing 子树的纯文本（用于链接 label） */
function phrasingToPlainText(nodes: PhrasingContent[]): string {
  let s = "";
  for (const n of nodes) {
    if (n.type === "text" || n.type === "inlineCode") s += n.value;
    else if ("children" in n) s += phrasingToPlainText(n.children as PhrasingContent[]);
  }
  return s;
}
