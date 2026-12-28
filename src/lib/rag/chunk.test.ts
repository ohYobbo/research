import { describe, it, expect } from "vitest";
import { estimateTokens, chunkDocument } from "./chunk";

describe("estimateTokens", () => {
  it("中文按字约 1 token，英文约 4 字符 1 token", () => {
    expect(estimateTokens("你好世界")).toBe(4);
    // "hello world" 11 字符 → ceil(11/4) = 3
    expect(estimateTokens("hello world")).toBe(3);
  });

  it("空串为 0", () => {
    expect(estimateTokens("")).toBe(0);
  });
});

describe("chunkDocument", () => {
  it("短文本只产出一个 chunk", () => {
    const chunks = chunkDocument("这是一段很短的话。");
    expect(chunks).toHaveLength(1);
    expect(chunks[0].seq).toBe(0);
    expect(chunks[0].content).toContain("很短");
  });

  it("长文本切成多块，每块不超 maxTokens", () => {
    const sentence = "这是用于测试分块的一句话。";
    const text = Array.from({ length: 60 }, () => sentence).join("");
    const chunks = chunkDocument(text, { maxTokens: 50, overlap: 10 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.tokenCount).toBeLessThanOrEqual(50);
    }
    // seq 连续递增
    expect(chunks.map((c) => c.seq)).toEqual(chunks.map((_, i) => i));
  });

  it("中文句子不被拦腰切断（整句落在同一块）", () => {
    const a = "第一句话讲的是猫。";
    const b = "第二句话讲的是狗。";
    // maxTokens 只够装一句，迫使 a、b 分到不同块，但每句都应完整不被切开
    const chunks = chunkDocument(a + b, { maxTokens: 12, overlap: 0 });
    const joined = chunks.map((c) => c.content);
    expect(joined.some((c) => c.includes(a))).toBe(true);
    expect(joined.some((c) => c.includes(b))).toBe(true);
  });

  it("相邻块带 overlap：后块开头复用前块结尾的句子", () => {
    // 每句约 6 token，maxTokens 14 一块可装两句，overlap 让后块回填前块末句
    const text = "一二三四五。六七八九十。甲乙丙丁戊。";
    const chunks = chunkDocument(text, { maxTokens: 14, overlap: 8 });
    expect(chunks.length).toBeGreaterThan(1);
    const firstTail = chunks[0].content.trim().slice(-6);
    expect(chunks[1].content).toContain(firstTail);
  });

  it("markdown 标题写入 chunk.metadata.heading", () => {
    const text = "# 研究背景\n这里是研究背景的正文内容。";
    const chunks = chunkDocument(text);
    expect(chunks[0].metadata.heading).toBe("研究背景");
  });

  it("超长无标点的单段被硬切，且每块不超 maxTokens", () => {
    const text = "甲".repeat(120); // 无句末标点
    const chunks = chunkDocument(text, { maxTokens: 30, overlap: 0 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.tokenCount).toBeLessThanOrEqual(30);
    }
  });
});

describe("chunkDocument：标题面包屑（v2 结构化切块）", () => {
  it("层级路径写入 headingPath，heading 保持最内层", () => {
    const text = "# 手册\n## 消息队列\n### 参数默认值\n连接数上限为一百。";
    const [c] = chunkDocument(text);
    expect(c.metadata.headingPath).toEqual(["手册", "消息队列", "参数默认值"]);
    expect(c.metadata.heading).toBe("参数默认值");
  });

  it("同级标题切换时栈正确回退", () => {
    const text = "# 手册\n## 甲组件\n甲的正文。\n## 乙组件\n乙的正文。";
    const chunks = chunkDocument(text);
    expect(chunks[0].metadata.headingPath).toEqual(["手册", "甲组件"]);
    expect(chunks[1].metadata.headingPath).toEqual(["手册", "乙组件"]);
  });

  it("embeddingText = 面包屑 + 换行 + 原文；content 不含面包屑", () => {
    const text = "# 手册\n## 消息队列\n连接数上限为一百。";
    const [c] = chunkDocument(text);
    expect(c.embeddingText).toBe("手册 > 消息队列\n连接数上限为一百。");
    expect(c.content).toBe("连接数上限为一百。");
  });

  it("无标题文档 embeddingText 等于 content", () => {
    const [c] = chunkDocument("没有任何标题的正文。");
    expect(c.embeddingText).toBe(c.content);
    expect(c.metadata.headingPath).toBeUndefined();
  });

  it("节边界强制分块：预算装得下也不跨节合并", () => {
    const text = "## 甲\n甲正文。\n## 乙\n乙正文。";
    const chunks = chunkDocument(text, { maxTokens: 500 });
    expect(chunks).toHaveLength(2);
    expect(chunks[0].content).toBe("甲正文。");
    expect(chunks[1].content).toBe("乙正文。");
  });

  it("overlap 不跨节回填：下一节开头不含上一节尾句", () => {
    const text = "## 甲\n甲一句。甲二句。\n## 乙\n乙一句。";
    const chunks = chunkDocument(text, { maxTokens: 500, overlap: 80 });
    expect(chunks).toHaveLength(2);
    expect(chunks[1].content).not.toContain("甲二句");
  });

  it("同节超预算仍带节内 overlap，且块路径一致", () => {
    const s = "这一节里的一句话。";
    const text = `## 长节\n${Array.from({ length: 20 }, () => s).join("")}`;
    const chunks = chunkDocument(text, { maxTokens: 40, overlap: 12 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.metadata.headingPath).toEqual(["长节"]);
    }
    const firstTail = chunks[0].content.trim().slice(-9);
    expect(chunks[1].content).toContain(firstTail);
  });
});

describe("chunkDocument：表格原子段", () => {
  const TABLE = "| 厂商 | 份额 |\n| --- | --- |\n| 比亚迪 | 31% |\n| 吉利 | 13% |";

  it("小表格与同节句子同块，行间换行保留", () => {
    const text = `## 格局\n前言一句。\n\n${TABLE}`;
    const [c] = chunkDocument(text);
    expect(c.content).toBe(`前言一句。\n${TABLE}`);
    expect(c.metadata.headingPath).toEqual(["格局"]);
  });

  it("表格装不下当前块时整体挪到下一块，不拆行", () => {
    const text = `## 格局\n${"前置句子占预算。".repeat(4)}\n\n${TABLE}`;
    const chunks = chunkDocument(text, { maxTokens: 40, overlap: 0 });
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    const tableChunk = chunks.find((c) => c.content.includes("比亚迪"));
    expect(tableChunk).toBeDefined();
    // 整表完整落在同一块
    expect(tableChunk!.content).toContain(TABLE);
  });

  it("超预算长表按行分片，每片复用表头，行不拦腰切", () => {
    const rows = Array.from(
      { length: 30 },
      (_, i) => `| 项目${i} | 数值${i}零零零 |`,
    );
    const text = `## 明细\n| 项目 | 数值 |\n| --- | --- |\n${rows.join("\n")}`;
    const chunks = chunkDocument(text, { maxTokens: 60, overlap: 0 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      // 每片都带表头 + 分隔行
      expect(c.content.startsWith("| 项目 | 数值 |\n| --- | --- |")).toBe(true);
      // 每行完整（行数 = 换行数 + 1，且每行都以 | 开头结尾）
      for (const line of c.content.split("\n")) {
        expect(line.startsWith("|")).toBe(true);
        expect(line.endsWith("|")).toBe(true);
      }
      expect(c.metadata.headingPath).toEqual(["明细"]);
    }
    // 所有数据行都在（没有行被丢弃或切碎）
    const all = chunks.map((c) => c.content).join("\n");
    for (const row of rows) expect(all).toContain(row);
  });
});
