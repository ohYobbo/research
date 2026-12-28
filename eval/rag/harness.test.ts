import { describe, expect, it } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  cosine,
  evaluate,
  expandHitsToSections,
  loadCorpus,
  loadQueries,
  retrieveTopK,
  snippetMatches,
  type CorpusDoc,
  type EmbedFns,
  type IndexedChunk,
  type RetrievedHit,
} from "./harness";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORPUS_DIR = path.join(HERE, "corpus");
const QUERIES_FILE = path.join(HERE, "queries.json");

const stripWs = (s: string) => s.replace(/\s+/g, "");

describe("评测数据完整性（防语料/查询集改坏）", () => {
  const docs = loadCorpus(CORPUS_DIR);
  const queries = loadQueries(QUERIES_FILE);
  const byId = new Map(docs.map((d) => [d.docId, d]));

  it("查询集非空且 id 唯一", () => {
    expect(queries.length).toBeGreaterThanOrEqual(20);
    expect(new Set(queries.map((q) => q.id)).size).toBe(queries.length);
  });

  it("每条查询的期望文档都存在于语料", () => {
    for (const q of queries) {
      expect(byId.has(q.doc), `${q.id} 的期望文档 ${q.doc} 不存在`).toBe(true);
    }
  });

  it("每条 snippet 都是期望文档的去空白子串（且不跨句）", () => {
    for (const q of queries) {
      const doc = byId.get(q.doc)!;
      for (const s of q.snippets) {
        expect(
          stripWs(doc.text).includes(stripWs(s)),
          `${q.id} 的 snippet「${s}」不在 ${q.doc} 中`,
        ).toBe(true);
        expect(
          /[。！？；]/.test(s.slice(0, -1)),
          `${q.id} 的 snippet「${s}」跨句（含句末标点），块边界可能把它切开`,
        ).toBe(false);
      }
    }
  });
});

describe("snippetMatches", () => {
  it("去空白后包含即中（中和 chunker 句间补空格）", () => {
    expect(snippetMatches("均价回落至 4.8 万元/吨。 后一句。", ["回落至4.8万元/吨"])).toBe(true);
    expect(snippetMatches("完全无关的内容。", ["回落至 4.8 万元/吨"])).toBe(false);
  });

  it("任一 snippet 命中即算中", () => {
    expect(snippetMatches("只有乙。", ["甲", "乙"])).toBe(true);
  });
});

describe("cosine / retrieveTopK", () => {
  it("余弦相似度正确且零向量安全", () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([0, 0], [1, 0])).toBe(0);
  });

  const mk = (content: string): IndexedChunk["chunk"] => ({
    seq: 0,
    content,
    embeddingText: content,
    tokenCount: 1,
    metadata: {},
  });
  const index: IndexedChunk[] = [
    { docId: "a", chunk: mk("甲"), embedding: [1, 0] },
    { docId: "b", chunk: mk("乙"), embedding: [0, 1] },
    { docId: "c", chunk: mk("丙"), embedding: [0.7, 0.7] },
  ];

  it("按相似度降序取 top-k", () => {
    const hits = retrieveTopK(index, [1, 0.1], { topK: 2, minSimilarity: 0 });
    expect(hits.map((h) => h.docId)).toEqual(["a", "c"]);
  });

  it("低于阈值的被过滤", () => {
    const hits = retrieveTopK(index, [1, 0], { topK: 3, minSimilarity: 0.5 });
    expect(hits.map((h) => h.docId)).toEqual(["a", "c"]);
  });
});

describe("evaluate 指标口径（假嵌入器）", () => {
  // 假嵌入器：按关键词出现与否给 2 维特征向量，可控排序
  const fake = (t: string): number[] => [
    t.includes("苹果") ? 1 : 0.01,
    t.includes("香蕉") ? 1 : 0.01,
  ];
  const embed: EmbedFns = {
    embedTexts: async (texts) => texts.map(fake),
    embedQuery: async (t) => fake(t),
  };
  const docs: CorpusDoc[] = [
    { docId: "a", text: "苹果的产地在烟台。" },
    { docId: "b", text: "香蕉的产地在海南。" },
  ];

  it("命中/未命中、MRR、分类型聚合都按定义计算", async () => {
    const report = await evaluate(
      docs,
      [
        { id: "q1", type: "direct", query: "苹果", doc: "a", snippets: ["产地在烟台"] },
        // 期望文档 a 会进 top-k（docHit），但 snippet 在 b 里 → snippetHit=false
        { id: "q2", type: "heading", query: "苹果", doc: "a", snippets: ["海南"] },
      ],
      embed,
      { topK: 2, minSimilarity: 0 },
    );

    expect(report.total).toBe(2);
    expect(report.docRecall).toBe(1);
    expect(report.snippetRecall).toBe(0.5);
    expect(report.recallAt1).toBe(0.5);
    expect(report.recallAt3).toBe(0.5);
    expect(report.mrr).toBe(0.5);

    const q1 = report.queries.find((r) => r.id === "q1")!;
    expect(q1.snippetHit).toBe(true);
    expect(q1.snippetRank).toBe(1);
    expect(q1.reciprocalRank).toBe(1);
    expect(q1.topDocs[0]).toBe("a");

    const q2 = report.queries.find((r) => r.id === "q2")!;
    expect(q2.docHit).toBe(true);
    expect(q2.snippetHit).toBe(false);
    expect(q2.snippetRank).toBe(0);
    expect(q2.reciprocalRank).toBe(0);

    expect(report.byType.direct.snippetRecall).toBe(1);
    expect(report.byType.heading.snippetRecall).toBe(0);
  });

  it("排名第二命中时 RR=1/2", async () => {
    const report = await evaluate(
      docs,
      [{ id: "q3", type: "direct", query: "香蕉", doc: "a", snippets: ["烟台"] }],
      embed,
      { topK: 2, minSimilarity: 0 },
    );
    expect(report.queries[0].topDocs).toEqual(["b", "a"]);
    expect(report.queries[0].snippetRank).toBe(2);
    expect(report.queries[0].reciprocalRank).toBe(0.5);
    expect(report.recallAt1).toBe(0);
    expect(report.recallAt3).toBe(1);
  });
});

describe("expandHitsToSections（父节回填内存版）", () => {
  const docs = new Map([
    [
      "m",
      {
        docId: "m",
        text: "## 甲\n### 说明\n甲一句。\n甲二句。\n### 另节\n另一句。",
      },
    ],
  ]);
  const hit = (over: Partial<RetrievedHit>): RetrievedHit => ({
    docId: "m",
    content: "甲二句。",
    similarity: 0.9,
    ...over,
  });

  it("命中替换为节子树；同节多命中合并占首位取最高相似度", () => {
    const out = expandHitsToSections(
      [
        hit({ headingPath: ["甲", "说明"], similarity: 0.9 }),
        hit({ content: "另一句。", headingPath: ["甲", "另节"], similarity: 0.8 }),
        hit({ content: "甲一句。", headingPath: ["甲", "说明"], similarity: 0.7 }),
      ],
      docs,
      2000,
    );
    expect(out).toHaveLength(2);
    expect(out[0].content).toBe("### 说明\n甲一句。\n甲二句。");
    expect(out[0].similarity).toBe(0.9);
    expect(out[1].content).toBe("### 另节\n另一句。");
  });

  it("超阈值或无 headingPath 保留原命中", () => {
    const out = expandHitsToSections(
      [hit({ headingPath: ["甲", "说明"] }), hit({ content: "无路径块" })],
      docs,
      2,
    );
    expect(out[0].content).toBe("甲二句。");
    expect(out[1].content).toBe("无路径块");
  });
});
