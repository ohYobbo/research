// @vitest-environment node
// sanitizeForFont 依赖字体真实 cmap（读子集 TTF），必须 node 环境。
import { describe, it, expect } from "vitest";
import { preserveCodeIndent, sanitizeForFont } from "./fonts";

describe("sanitizeForFont", () => {
  it("键帽 emoji 只留基数字：1️⃣ → 1（去掉 U+FE0F/U+20E3，不再与标题重叠）", () => {
    // convo1「后室」标题里的真实内容
    expect(sanitizeForFont("1️⃣ 如何进入后室？")).toBe("1 如何进入后室？");
    expect(sanitizeForFont("2️⃣ 层级")).toBe("2 层级");
  });

  it("行首 emoji 连同其后空格一并清掉：📊 数据分析 → 数据分析", () => {
    expect(sanitizeForFont("📊 数据分析")).toBe("数据分析");
    expect(sanitizeForFont("🎯 目标")).toBe("目标");
  });

  it("句中 emoji 造成的重复空格折叠为一个：A 📊 B → A B", () => {
    expect(sanitizeForFont("A 📊 B")).toBe("A B");
  });

  it("有语义的箭头替换成 ASCII，不整段删除：Agent ↔ 工具 → Agent <-> 工具", () => {
    expect(sanitizeForFont("Agent ↔ 工具")).toBe("Agent <-> 工具");
    expect(sanitizeForFont("◄ 上一步 ► 下一步")).toBe("< 上一步 > 下一步");
  });

  it("字体已收录的符号保持原样（→ 在子集内，不被替换）", () => {
    expect(sanitizeForFont("思考→行动→反思")).toBe("思考→行动→反思");
  });

  it("对钩/叉映射到子集内字形，不把对比表单元格删成空（语义反转）", () => {
    // √ (U+221A) 与 × (U+00D7) 都在 GB2312 子集内
    expect(sanitizeForFont("✓ 支持")).toBe("√ 支持");
    expect(sanitizeForFont("✗ 不支持")).toBe("× 不支持");
    expect(sanitizeForFont("✅ 完成 ❌ 失败")).toBe("√ 完成 × 失败");
    expect(sanitizeForFont("☑ 勾选 ☐ 未选")).toBe("[√] 勾选 [ ] 未选");
  });

  it("跨 run 边界的既有空格不被吞（避免把「粗体 后文」黏成「粗体后文」）", () => {
    expect(sanitizeForFont(" 后文")).toBe(" 后文");
    expect(sanitizeForFont("正常 一句话")).toBe("正常 一句话");
  });

  it("常见 CJK 与 ASCII 原样保留；换行/制表符不动", () => {
    expect(sanitizeForFont("中文 English 123 —— ①②③")).toBe("中文 English 123 —— ①②③");
    expect(sanitizeForFont("第一行\n第二行\t制表")).toBe("第一行\n第二行\t制表");
  });

  it("孤立变体选择符/ZWJ 被丢弃", () => {
    expect(sanitizeForFont("©️ 版权")).toBe("© 版权"); // © 在子集内保留，仅去掉 U+FE0F
    expect(sanitizeForFont("a‍b")).toBe("ab"); // ZWJ 丢弃
  });

  it("空串/无异常字符直接返回", () => {
    expect(sanitizeForFont("")).toBe("");
    expect(sanitizeForFont("普通中文段落")).toBe("普通中文段落");
  });

  it("代码块模式 collapseWhitespace=false：对齐空格一律保留，只逐码点替换/丢弃", () => {
    // 框图缩进/双空格是对齐语义，不折叠；→ 在子集内保留
    expect(sanitizeForFont("├──  需要工具吗？ → 是", { collapseWhitespace: false })).toBe(
      "├──  需要工具吗？ → 是",
    );
    // 对照：正文模式会折叠丢弃 emoji 后遗留的空格
    expect(sanitizeForFont("📊 数据")).toBe("数据");
  });

  it("框线字符（─│┌┐└┘）在子集内，代码块清洗不误删且不折叠空白", () => {
    const box = "┌─┐\n│  │\n└─┘";
    expect(sanitizeForFont(box, { collapseWhitespace: false })).toBe(box);
  });

  it("mono 下：方向箭头 ↔ 保留原生，实心三角连接箭头 ◄ ► 强制换半宽 <>（保框图对齐）", () => {
    // 正文字体（Noto Sans SC）无这些箭头 → 一律替换成 ASCII（─ 在正文子集内，保留）
    expect(sanitizeForFont("Agent ↔ 界面")).toBe("Agent <-> 界面");
    expect(sanitizeForFont("◄─► 连接")).toBe("<─> 连接");
    // 代码块字体（Sarasa）有 ↔ → 原样保留（行内、非结构，且无干净 1 格 ASCII 等价）
    expect(sanitizeForFont("Agent ↔ 界面", { mono: true, collapseWhitespace: false })).toBe(
      "Agent ↔ 界面",
    );
    // ◄ ►（Sarasa 有，但全宽 2 格）→ 强制换半宽 <>，使 `◄──►` 连接线回到框线网格、不右推方框
    expect(sanitizeForFont("◄─► 连接", { mono: true, collapseWhitespace: false })).toBe(
      "<─> 连接",
    );
    expect(sanitizeForFont("A ◄───────► B", { mono: true, collapseWhitespace: false })).toBe(
      "A <───────> B",
    );
  });
});

describe("preserveCodeIndent", () => {
  const NBSP = " ";

  it("行首空格换成 U+00A0（防 react-pdf 折叠行首空白致缩进丢失），行内空格不动", () => {
    // 树形图 `    ├──` 子节点：4 个行首空格 → 4 个 NBSP，├── 后的内容与行内空格保持原样
    expect(preserveCodeIndent("    ├── 多Agent 子节点")).toBe(`${NBSP.repeat(4)}├── 多Agent 子节点`);
    // 以字符起头的行不受影响（缩进本就在字符之后，react-pdf 不折叠）
    expect(preserveCodeIndent("│   ├── 单Agent")).toBe("│   ├── 单Agent");
  });

  it("逐行处理：只换每行行首，多行框图各行缩进独立保留", () => {
    const src = "┌───┐\n  │ x │\n    └───┘";
    expect(preserveCodeIndent(src)).toBe(`┌───┐\n${NBSP.repeat(2)}│ x │\n${NBSP.repeat(4)}└───┘`);
  });

  it("行首制表符按 4 空格展开再转 NBSP", () => {
    expect(preserveCodeIndent("\tcode")).toBe(`${NBSP.repeat(4)}code`);
  });

  it("无行首空白 / 空串原样返回", () => {
    expect(preserveCodeIndent("no-indent")).toBe("no-indent");
    expect(preserveCodeIndent("")).toBe("");
  });
});
