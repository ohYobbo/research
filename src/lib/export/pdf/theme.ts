/**
 * PDF 版式设计 token 与样式表，镜像 minimax 设计系统（黑白单色 + Supabase 绿强调；绿与 Web 侧同样拆两档：brand 亮绿只做装饰、brandText 深绿供链接/角标等文字）。
 * PDF 是白纸打印物，统一取浅色主题值（与 globals.css 的 @theme 一致）。
 */
import { StyleSheet } from "@react-pdf/renderer";
import { FONT_FAMILY, MONO_CJK_FAMILY, MONO_FAMILY } from "./fonts";

export const COLORS = {
  ink: "#0a0a0a",
  body: "#222222",
  steel: "#5f5f5f",
  muted: "#a8aab2",
  hairline: "#e5e7eb",
  surface: "#f7f8fa",
  brand: "#3ecf8e",
  brandText: "#006239",
  canvas: "#ffffff",
} as const;

export const styles = StyleSheet.create({
  page: {
    paddingTop: 52,
    paddingBottom: 56,
    paddingHorizontal: 52,
    fontFamily: FONT_FAMILY,
    fontSize: 10.5,
    lineHeight: 1.6,
    color: COLORS.body,
  },
  footer: {
    position: "absolute",
    bottom: 26,
    left: 52,
    right: 52,
    // 显式高度是刚需，不是样式微调：fixed + render（页码）+ bottom 定位的元素在
    // 多页（约 6 页以上）文档里，react-pdf 逐页重排时高度自动测量会产出非有限值，
    // pdfkit 拿到垃圾坐标（如 -9.9e21）直接抛错 → 整个导出 500。给定高度即免除测量、
    // 定位稳定（研究长文动辄十余页，缺此值必崩）。fontSize 8 单行，16 足够不裁切。
    height: 16,
    textAlign: "center",
    fontSize: 8,
    lineHeight: 1.2,
    color: COLORS.muted,
  },

  // 标题头（页首，非独立封面页）
  cover: { marginBottom: 20 },
  coverBar: { width: 40, height: 4, backgroundColor: COLORS.brand, marginBottom: 12 },
  brand: {
    fontSize: 9,
    letterSpacing: 1,
    color: COLORS.steel,
    marginBottom: 8,
    textTransform: "uppercase",
  },
  coverTitle: {
    fontSize: 24,
    fontWeight: 700,
    lineHeight: 1.28,
    color: COLORS.ink,
    marginBottom: 8,
  },
  coverMeta: { fontSize: 10, color: COLORS.muted },
  coverRule: { borderBottomWidth: 1, borderBottomColor: COLORS.hairline, marginTop: 16 },

  // 标题
  h1: { fontSize: 18, fontWeight: 700, color: COLORS.ink, marginTop: 20, marginBottom: 8, lineHeight: 1.3 },
  h2: { fontSize: 14.5, fontWeight: 700, color: COLORS.ink, marginTop: 16, marginBottom: 7, lineHeight: 1.3 },
  h3: { fontSize: 12.5, fontWeight: 700, color: COLORS.ink, marginTop: 13, marginBottom: 6, lineHeight: 1.3 },
  h4: { fontSize: 11, fontWeight: 700, color: COLORS.body, marginTop: 11, marginBottom: 5, lineHeight: 1.3 },

  // 中文不用两端对齐：justify 会把 CJK 字间距撑爆、并在换行处插连字符，惨不忍睹。左对齐。
  paragraph: { marginBottom: 8, textAlign: "left" },

  // 行内
  bold: { fontWeight: 700 },
  italic: { fontStyle: "italic" },
  strike: { textDecoration: "line-through" },
  link: { color: COLORS.brandText, textDecoration: "none" },
  inlineCode: {
    fontFamily: MONO_FAMILY,
    fontSize: 9.5,
    color: "#00553a",
    backgroundColor: COLORS.surface,
  },
  citation: { fontSize: 8, color: COLORS.brandText },

  // 列表
  listRow: { flexDirection: "row", marginBottom: 4 },
  listMarker: { width: 18, color: COLORS.steel },
  listMarkerOrdered: { width: 22, color: COLORS.steel },
  listBody: { flex: 1 },
  nestedList: { marginTop: 4, marginLeft: 6 },

  // 引用块
  quote: {
    borderLeftWidth: 3,
    borderLeftColor: COLORS.brand,
    backgroundColor: COLORS.surface,
    paddingVertical: 6,
    paddingHorizontal: 12,
    marginBottom: 8,
    color: COLORS.steel,
  },

  // 代码块
  codeBlock: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.hairline,
    borderRadius: 4,
    padding: 10,
    marginBottom: 8,
  },
  // 代码块用 Sarasa Mono SC（终端网格等宽）：框线/ASCII = 半宽、CJK = 全宽（2×），与 LLM 画
  // ASCII 树形图/框图所用的终端单元格模型一致，中文代码与框图都能严丝合缝对齐。行内代码仍用
  // Courier（见 inlineCode）。字宽机理见 fonts.ts 的 MONO_CJK_FAMILY 注释。
  codeText: { fontFamily: MONO_CJK_FAMILY, fontSize: 9, lineHeight: 1.45, color: "#333333" },

  // 表格
  table: { borderWidth: 1, borderColor: COLORS.hairline, borderRadius: 4, marginBottom: 8 },
  tableRow: { flexDirection: "row" },
  tableHeaderRow: { flexDirection: "row", backgroundColor: COLORS.surface },
  cell: {
    flex: 1,
    paddingVertical: 5,
    paddingHorizontal: 7,
    borderRightWidth: 1,
    borderRightColor: COLORS.hairline,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.hairline,
  },
  cellText: { fontSize: 9.5, lineHeight: 1.4 },
  headerCellText: { fontSize: 9.5, fontWeight: 700, color: COLORS.ink, lineHeight: 1.4 },

  divider: { borderBottomWidth: 1, borderBottomColor: COLORS.hairline, marginVertical: 12 },
  imageCaption: { fontSize: 9, color: COLORS.muted, marginBottom: 8 },

  // 来源
  refs: { marginTop: 22, paddingTop: 12, borderTopWidth: 1, borderTopColor: COLORS.hairline },
  refsTitle: { fontSize: 12.5, fontWeight: 700, color: COLORS.ink, marginBottom: 8 },
  refRow: { flexDirection: "row", marginBottom: 5 },
  refIndex: { width: 24, color: COLORS.brandText, fontSize: 9 },
  refText: { flex: 1, fontSize: 9, color: COLORS.steel, lineHeight: 1.45 },
});
