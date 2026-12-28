/**
 * IR 块/行内 → @react-pdf 组件。约束：<Text> 内只能放 <Text>/<Link>，块级用 <View>。
 */
import { Fragment, type ReactNode } from "react";
import { Link, Text, View } from "@react-pdf/renderer";
import type { Align, InlineRun, IrBlock, ListBlock, TableBlock } from "../ir";
import { preserveCodeIndent, sanitizeForFont } from "./fonts";
import { styles } from "./theme";

const HEADING_STYLE = {
  1: styles.h1,
  2: styles.h2,
  3: styles.h3,
  4: styles.h4,
  5: styles.h4,
  6: styles.h4,
} as const;

// react-pdf 只按空格断词，无空格的中文长串会被当成不可断整词（换行怪异）。在相邻 CJK 字符间
// 插入零宽空格 U+200B 提供断点，改善中文换行。并遵守基本禁则：闭合标点不落行首、开引号不留行尾。
const CJK_BREAK = String.fromCharCode(0x200b);
const CJK = /[⺀-鿿豈-﫿＀-￯]/;
const NO_BREAK_BEFORE = "。，、；：？！）］｝】」』〉》〕”’·…%‰";
const NO_BREAK_AFTER = "（［｛【「『〈《〔“‘";

export function cjkBreakable(text: string): string {
  if (text.length < 2) return text;
  const chars = Array.from(text);
  let out = chars[0];
  for (let i = 1; i < chars.length; i++) {
    const prev = chars[i - 1];
    const cur = chars[i];
    if (
      CJK.test(prev) &&
      CJK.test(cur) &&
      !NO_BREAK_BEFORE.includes(cur) &&
      !NO_BREAK_AFTER.includes(prev)
    ) {
      out += CJK_BREAK;
    }
    out += cur;
  }
  return out;
}

export function renderBlocks(blocks: IrBlock[]): ReactNode {
  return blocks.map((b, i) => <Fragment key={i}>{renderBlock(b)}</Fragment>);
}

function renderBlock(block: IrBlock, compactPara = false): ReactNode {
  switch (block.type) {
    case "heading":
      return <Text style={HEADING_STYLE[block.level]}>{renderInline(block.runs)}</Text>;
    case "paragraph":
      return (
        <Text style={compactPara ? undefined : styles.paragraph}>{renderInline(block.runs)}</Text>
      );
    case "list":
      return renderList(block);
    case "blockquote":
      return (
        <View style={styles.quote}>
          {block.blocks.map((b, i) => (
            <Fragment key={i}>{renderBlock(b, true)}</Fragment>
          ))}
        </View>
      );
    case "code":
      // 代码块用 Sarasa Mono SC（见 theme.codeText）：终端网格等宽，框线=ASCII 半宽、CJK 全宽，
      // ASCII 框图/树形图严丝合缝。先 preserveCodeIndent 把行首缩进换成 U+00A0（否则 react-pdf 折叠
      // 行首空白致跨层错位）；再按代码块字体 cmap 清洗（mono:true，故 ↔ ◄ ► 等被保留）；
      // collapseWhitespace=false —— 代码/框图里空格是对齐语义，绝不折叠。
      return (
        <View style={styles.codeBlock}>
          <Text style={styles.codeText}>
            {sanitizeForFont(preserveCodeIndent(block.value), {
              mono: true,
              collapseWhitespace: false,
            })}
          </Text>
        </View>
      );
    case "table":
      return renderTable(block);
    case "divider":
      return <View style={styles.divider} />;
    case "image":
      return (
        <Text style={styles.imageCaption}>
          [图片{block.alt ? `：${sanitizeForFont(block.alt)}` : ""}]
        </Text>
      );
    default:
      return null;
  }
}

function renderList(block: ListBlock): ReactNode {
  return (
    <View>
      {block.items.map((item, i) => (
        <View key={i} style={styles.listRow}>
          <Text style={block.ordered ? styles.listMarkerOrdered : styles.listMarker}>
            {block.ordered ? `${i + 1}.` : "•"}
          </Text>
          <View style={styles.listBody}>
            {item.blocks.map((b, j) => (
              <Fragment key={j}>
                {b.type === "list" ? (
                  <View style={styles.nestedList}>{renderBlock(b)}</View>
                ) : (
                  renderBlock(b, true)
                )}
              </Fragment>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

function renderTable(block: TableBlock): ReactNode {
  const cols = Math.max(block.header.length, ...block.rows.map((r) => r.length), 1);
  const cellStyle = (c: number) =>
    c === cols - 1 ? { ...styles.cell, borderRightWidth: 0 } : styles.cell;
  const alignFor = (c: number): Align => block.align[c] ?? "left";

  return (
    <View style={styles.table}>
      <View style={styles.tableHeaderRow}>
        {padCells(block.header, cols).map((cell, c) => (
          <View key={c} style={cellStyle(c)}>
            <Text style={{ ...styles.headerCellText, textAlign: alignFor(c) }}>
              {renderInline(cell)}
            </Text>
          </View>
        ))}
      </View>
      {block.rows.map((row, r) => (
        <View key={r} style={styles.tableRow}>
          {padCells(row, cols).map((cell, c) => (
            <View key={c} style={cellStyle(c)}>
              <Text style={{ ...styles.cellText, textAlign: alignFor(c) }}>{renderInline(cell)}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

function padCells(cells: InlineRun[][], cols: number): InlineRun[][] {
  const out = cells.slice();
  while (out.length < cols) out.push([]);
  return out;
}

function renderInline(runs: InlineRun[]): ReactNode {
  return runs.map((run, i) => {
    if (run.type === "citation") {
      return (
        <Text key={i} style={styles.citation}>
          [{run.index}]
        </Text>
      );
    }
    if (run.type === "link") {
      return (
        <Link
          key={i}
          src={run.href}
          style={{
            ...styles.link,
            ...(run.bold ? styles.bold : {}),
            ...(run.italic ? styles.italic : {}),
          }}
        >
          {cjkBreakable(sanitizeForFont(run.value))}
        </Link>
      );
    }
    return (
      <Text
        key={i}
        style={{
          ...(run.bold ? styles.bold : {}),
          ...(run.italic ? styles.italic : {}),
          ...(run.strike ? styles.strike : {}),
          ...(run.code ? styles.inlineCode : {}),
        }}
      >
        {cjkBreakable(sanitizeForFont(run.value))}
      </Text>
    );
  });
}
