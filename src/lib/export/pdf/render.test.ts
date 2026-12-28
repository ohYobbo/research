// @vitest-environment node
import { describe, it, expect } from "vitest";
import { extractText, getDocumentProxy } from "unpdf";
import { parseMarkdownToIr } from "../markdown-ir";
import { renderResearchPdf } from "./render";

/** 渲染层只吃 IR + 标题（定题在 resolveReportTitle，见 report-title.test.ts）。 */
const docOf = (md: string) => parseMarkdownToIr(md);

const SAMPLE = `# 市场分析 ROI 概览

这是**关键结论**与*斜体强调*，来自权威来源[1]，另有补充[2]与未知编号[99]。参见 [示例文档](https://www.example.com/doc)。

## 核心指标

- 增长率 30%
- 留存提升

| 指标 | 值 |
| :-- | --: |
| ROI | 3.2x |

> 引用要点：需要横纵对比。

\`\`\`ts
const x = 1;
\`\`\`
`;

describe("renderResearchPdf", () => {
  it("产出合法 PDF 且含预期文本层与来源域名", async () => {
    const buf = await renderResearchPdf({
      title: "AI 市场研究报告",
      doc: docOf(SAMPLE),
      sources: [
        { index: 1, title: "权威报告", kind: "web", url: "https://www.example.com/a" },
        { index: 2, title: "内部文档", kind: "doc", section: "第 3 节" },
      ],
      date: new Date(2026, 6, 7),
    });

    expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(2000);

    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await extractText(pdf, { mergePages: true });
    expect(text).toContain("ROI");
    expect(text).toContain("example.com");
  });

  it("无来源时也能出 PDF（不渲染来源区）", async () => {
    const buf = await renderResearchPdf({ title: "简单问题", doc: docOf("一段普通回答。") });
    expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });

  // 回归：多页长文曾因 fixed+render+bottom 定位的页码脚在逐页重排时算出非有限坐标，
  // pdfkit 抛「unsupported number」→ 导出 500。研究长文动辄十余页，此前必崩。
  // theme.ts 给页脚显式 height 后修复。这里造一篇 ~10+ 页的文档确保不再抛错。
  it("多页长文（含页码脚）能正常导出，不再触发 pdfkit 坐标崩溃", async () => {
    const longAnswer = Array.from(
      { length: 400 },
      (_, i) => `## 第 ${i + 1} 节标题\n\n这是第 ${i + 1} 段正文，用于把文档撑到十余页以验证页码脚不崩。`,
    ).join("\n\n");
    const buf = await renderResearchPdf({ title: "超长研究报告", doc: docOf(longAnswer) });
    expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(buf.length).toBeGreaterThan(10000);
  }, 30000);

  // 回归：emoji / 键帽序列 / 未收录符号会被字体清洗层剔除或替换，既不与标题重叠也不崩。
  it("标题与正文里的 emoji/键帽/箭头被清洗后仍产出可读 PDF", async () => {
    const buf = await renderResearchPdf({
      title: "📊 研究 1️⃣ 概览",
      doc: docOf("# 1️⃣ 如何进入\n\nAgent ↔ 工具，思考→行动。📊 数据分析很关键[1]。"),
      sources: [{ index: 1, title: "来源 🎯 报告", kind: "web", url: "https://www.example.com/a" }],
    });
    expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await extractText(pdf, { mergePages: true });
    // 键帽/emoji 的组合码点与 emoji 本身不应出现在文本层
    expect(text).not.toMatch(/️|⃣/);
    expect(text).not.toContain("📊");
    expect(text).not.toContain("🎯");
    // 文本层里中文断行点（U+200B）会被抽取成空格，比对 CJK 子串前先去掉空白
    const compact = text.replace(/[\s​]/g, "");
    // 语义箭头替换为 ASCII；基数字、→（子集内保留）与正文都在
    expect(compact).toContain("<->");
    expect(compact).toContain("思考→行动");
    expect(compact).toContain("数据分析");
    expect(compact).toContain("如何进入");
  });

  // 回归：含中文与框线字符的代码块（树形图/框图）此前用 Courier 渲染 → 中文被映射成随机拉丁
  // 乱码、框线消失。改用 Sarasa Mono SC（终端网格等宽）后框线与中文都渲染、且严丝合缝对齐。
  // 判据用「框线整段」而非 CJK 串：Courier 无框线字形（渲染/抽取皆不可能得到 ┌─────┐），故框线
  // 出现即证明代码块已用可渲中文的等宽字体；而 react-pdf 多次渲染下个别 CJK 字的 ToUnicode 抽取
  // 会串味（视觉正常、文本层偶发乱码），不作 CJK 串精确断言以免闪测。
  it("含框线的代码块（树形图）用等宽字体渲染出框线，不再是 Courier 乱码", async () => {
    const answer = "正文\n\n```\n┌─────┐\n│ 中文标签 │\n└──┬──┘\n Agent ↔ 界面\n```\n";
    const buf = await renderResearchPdf({ title: "结构图", doc: docOf(answer) });
    expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await extractText(pdf, { mergePages: true });
    const compact = text.replace(/[\s​]/g, "");
    expect(compact).toContain("┌─────┐"); // 框线整段渲染成真实字形（Courier 不可能）
    expect(compact).toContain("└──┬──┘"); // 另一段框线，进一步排除偶发串味
  });

  // 回归：代码块行首缩进。react-pdf 把每行行首空白折叠成负偏移——首字符一律吸附到内容左边界，
  // 以空格起头的行（树形图子节点、跨层框图连接线）丢失缩进、跨层错位。preserveCodeIndent 把行首
  // 空格换成 U+00A0 兜住。判据：空格缩进行（child）的首字形 x 必须明显右于无缩进行（root）。
  it("代码块行首空格缩进被保留：缩进行的首字形 x 明显右于无缩进行", async () => {
    const answer = "```\n├── root\n    ├── child\n```\n";
    const buf = await renderResearchPdf({ title: "缩进", doc: docOf(answer) });
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const page = await pdf.getPage(1);
    const tc = await page.getTextContent();
    const items = (tc.items as { str: string; transform: number[] }[]).filter((i) => i.str.trim());
    const rootX = items.find((i) => i.str.includes("root"))?.transform[4];
    const childX = items.find((i) => i.str.includes("child"))?.transform[4];
    expect(rootX).toBeDefined();
    expect(childX).toBeDefined();
    // 4 个半宽空格 ≈ 18pt 缩进；给足容差只验「确实缩进了」而非精确值（防折叠回归即 childX≈rootX）
    expect(childX! - rootX!).toBeGreaterThan(12);
  });

  // #9 验收点 4：长标题换行不截断。封面标题走 cjkBreakable 提供 CJK 断点后应整串渲染、多行排布。
  // 判据两条：(a) 标题**结尾**的 ASCII 标记仍进文本层——被截掉就没了；(b) 该标记落在正文框内。
  // (b) 是关键：若没有 CJK 断点、标题排不下又不换行，结尾会被推到右边界之外（溢出/裁切），x 远超
  // 内容右边界。A4 宽 595.28pt、theme.page 左右各留白 52pt → 内容区 x ∈ [52, 543.28]。
  it("长标题不截断：全文进入文本层且结尾落在正文框内（已换行）", async () => {
    const longTitle =
      "关于全球人工智能产业链上下游竞争格局与未来五年投资机会的超长研究报告标题OMEGALONGTITLE";
    const buf = await renderResearchPdf({ title: longTitle, doc: docOf("正文一段。") });
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    const { text } = await extractText(pdf, { mergePages: true });
    const compact = text.replace(/[\s​]/g, "");
    expect(compact).toContain("OMEGALONGTITLE"); // 结尾标记在 → 未截断

    const page = await pdf.getPage(1);
    const items = (await page.getTextContent()).items as {
      str: string;
      transform: number[];
    }[];
    const tail = items.find((i) => i.str.includes("OMEGALONGTITLE"));
    expect(tail).toBeDefined();
    const tailX = tail!.transform[4];
    expect(tailX).toBeGreaterThanOrEqual(51); // 未跑到左留白外
    expect(tailX).toBeLessThan(543.28); // 未溢出右边界 → 说明确实换行了
  });
});
