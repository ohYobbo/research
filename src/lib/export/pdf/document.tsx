/**
 * 研究报告 PDF 文档：页首标题头（accent bar + 品牌 + 标题 + 日期）→ 正文 → 来源页脚注区。
 * 页脚固定显示页码。导出单元是"当前一轮"，故用页首标题头而非独立封面页，短答不浪费整页。
 */
import { Document, Page, Text, View } from "@react-pdf/renderer";
import type { SourceRef } from "@/lib/ai/types";
import type { IrDocument } from "../ir";
import { cjkBreakable, renderBlocks } from "./blocks";
import { sanitizeForFont } from "./fonts";
import { styles } from "./theme";

export interface ResearchDocumentProps {
  title: string;
  dateText: string;
  doc: IrDocument;
  sources: SourceRef[];
}

export function ResearchDocument({ title, dateText, doc, sources }: ResearchDocumentProps) {
  return (
    <Document title={title} author="AiHead" creator="AiHead 深入分析">
      <Page size="A4" style={styles.page}>
        <Text
          style={styles.footer}
          render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`}
          fixed
        />
        <View style={styles.cover}>
          <View style={styles.coverBar} />
          <Text style={styles.brand}>深入分析 · AiHead</Text>
          {/* 长标题（尤其无空格的中文长串）需换行不截断：与正文一致插零宽空格提供 CJK 断点 */}
          <Text style={styles.coverTitle}>{cjkBreakable(sanitizeForFont(title))}</Text>
          <Text style={styles.coverMeta}>{dateText}</Text>
          <View style={styles.coverRule} />
        </View>
        {renderBlocks(doc.blocks)}
        {sources.length > 0 ? <References sources={sources} /> : null}
      </Page>
    </Document>
  );
}

function References({ sources }: { sources: SourceRef[] }) {
  const sorted = [...sources].sort((a, b) => a.index - b.index);
  return (
    <View style={styles.refs} wrap>
      <Text style={styles.refsTitle}>来源</Text>
      {sorted.map((s) => (
        <View key={s.index} style={styles.refRow} wrap={false}>
          <Text style={styles.refIndex}>[{s.index}]</Text>
          <Text style={styles.refText}>{sanitizeForFont(sourceLine(s))}</Text>
        </View>
      ))}
    </View>
  );
}

function sourceLine(s: SourceRef): string {
  const parts: string[] = [s.title || s.url || "未命名来源"];
  if (s.kind === "doc") {
    if (s.section) parts.push(s.section);
  } else if (s.url) {
    parts.push(shortUrl(s.url));
  }
  if (s.publishedDate) parts.push(s.publishedDate);
  return parts.join("  ·  ");
}

function shortUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
