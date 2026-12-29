import { describe, it, expect, vi } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import type { RetrievedChunk } from "@/lib/rag/retrieve";
import {
  loadFulltextAttachments,
  expandSmallDocsToFulltext,
  expandChunksToSections,
  extractSection,
} from "./fulltext";

interface DocRow {
  id: string;
  title: string;
  chunkCount: number;
  userId?: string;
  status?: string;
}

function makeDeps(opts: {
  docs?: DocRow[];
  queryError?: Error;
  files?: Record<string, string>;
}) {
  const getAll = vi.fn(async (...refs: Array<{ id: string }>) => {
    if (opts.queryError) throw opts.queryError;
    const byId = new Map((opts.docs ?? []).map((d) => [d.id, d]));
    return refs.map((r) => {
      const row = byId.get(r.id);
      return {
        id: r.id,
        exists: Boolean(row),
        data: () =>
          row
            ? {
                userId: row.userId ?? "u1",
                status: row.status ?? "ready",
                title: row.title,
                chunkCount: row.chunkCount,
              }
            : undefined,
      };
    });
  });

  const db = {
    collection: () => ({ doc: (id: string) => ({ id }) }),
    getAll,
  } as unknown as Firestore;

  const downloadFn = vi.fn(async (userId: string, docId: string) => {
    const key = `${userId}/${docId}.extract.md`;
    return opts.files?.[key] ?? null;
  });

  return { db, getAll, downloadFn };
}

const U = "u1";

describe("loadFulltextAttachments", () => {
  it("空 docIds → 直接返回空，不查库", async () => {
    const { db, getAll, downloadFn } = makeDeps({});
    const r = await loadFulltextAttachments(db, U, [], { downloadFn });
    expect(r).toEqual({ docs: [], omittedTitles: [], truncated: false });
    expect(getAll).not.toHaveBeenCalled();
  });

  it("只取未入 RAG（chunkCount=0）的文档，读派生 md 全文", async () => {
    const { db, downloadFn } = makeDeps({
      docs: [
        { id: "d1", title: "便签", chunkCount: 0 },
        { id: "d2", title: "大报告", chunkCount: 5 },
      ],
      files: { "u1/d1.extract.md": "# 便签\n很短的内容" },
    });
    const r = await loadFulltextAttachments(db, U, ["d1", "d2"], { downloadFn });
    expect(r.docs).toEqual([
      { docId: "d1", title: "便签", markdown: "# 便签\n很短的内容", clipped: false },
    ]);
    expect(r.omittedTitles).toEqual([]);
    expect(r.truncated).toBe(false);
    expect(downloadFn).toHaveBeenCalledTimes(1);
    expect(downloadFn).toHaveBeenCalledWith("u1", "d1");
  });

  it("派生文件缺失 → 跳过该文档，不打断也不计入省略", async () => {
    const { db, downloadFn } = makeDeps({
      docs: [{ id: "d1", title: "T", chunkCount: 0 }],
      files: {},
    });
    const r = await loadFulltextAttachments(db, U, ["d1"], { downloadFn });
    expect(r).toEqual({ docs: [], omittedTitles: [], truncated: false });
  });

  it("空白 markdown → 跳过", async () => {
    const { db, downloadFn } = makeDeps({
      docs: [{ id: "d1", title: "T", chunkCount: 0 }],
      files: { "u1/d1.extract.md": "   \n  " },
    });
    const r = await loadFulltextAttachments(db, U, ["d1"], { downloadFn });
    expect(r.docs).toEqual([]);
  });

  it("超累计预算、剩余额度充足 → 末篇按 token 截断并标 clipped", async () => {
    const { db, downloadFn } = makeDeps({
      docs: [
        { id: "d1", title: "A", chunkCount: 0 },
        { id: "d2", title: "B", chunkCount: 0 },
      ],
      files: {
        "u1/d1.extract.md": "甲".repeat(80),
        "u1/d2.extract.md": "乙".repeat(500),
      },
    });
    const r = await loadFulltextAttachments(db, U, ["d1", "d2"], {
      maxTotalTokens: 300,
      downloadFn,
    });
    expect(r.truncated).toBe(true);
    expect(r.omittedTitles).toEqual([]);
    expect(r.docs).toHaveLength(2);
    expect(r.docs[0]).toMatchObject({ markdown: "甲".repeat(80), clipped: false });
    expect(r.docs[1].clipped).toBe(true);
    expect(r.docs[1].markdown).toHaveLength(220);
  });

  it("超预算且剩余额度过小（<100 token）→ 末篇整篇省略并点名", async () => {
    const { db, downloadFn } = makeDeps({
      docs: [
        { id: "d1", title: "A", chunkCount: 0 },
        { id: "d2", title: "B", chunkCount: 0 },
      ],
      files: {
        "u1/d1.extract.md": "甲".repeat(90),
        "u1/d2.extract.md": "乙".repeat(70),
      },
    });
    const r = await loadFulltextAttachments(db, U, ["d1", "d2"], {
      maxTotalTokens: 150,
      downloadFn,
    });
    expect(r.truncated).toBe(true);
    expect(r.docs).toHaveLength(1);
    expect(r.docs[0].markdown).toHaveLength(90);
    expect(r.omittedTitles).toEqual(["B"]);
  });

  it("预算耗尽后其余候选一律点名省略", async () => {
    const { db, downloadFn } = makeDeps({
      docs: [
        { id: "d1", title: "A", chunkCount: 0 },
        { id: "d2", title: "B", chunkCount: 0 },
        { id: "d3", title: "C", chunkCount: 0 },
      ],
      files: {
        "u1/d1.extract.md": "甲".repeat(200),
        "u1/d2.extract.md": "乙".repeat(10),
        "u1/d3.extract.md": "丙".repeat(10),
      },
    });
    const r = await loadFulltextAttachments(db, U, ["d1", "d2", "d3"], {
      maxTotalTokens: 150,
      downloadFn,
    });
    expect(r.docs).toHaveLength(1);
    expect(r.docs[0].clipped).toBe(true);
    expect(r.docs[0].markdown).toHaveLength(150);
    expect(r.omittedTitles).toEqual(["B", "C"]);
    expect(r.truncated).toBe(true);
  });

  it("查询失败 → 降级为空，不抛错", async () => {
    const { db, downloadFn } = makeDeps({ queryError: new Error("db down") });
    const r = await loadFulltextAttachments(db, U, ["d1"], { downloadFn });
    expect(r).toEqual({ docs: [], omittedTitles: [], truncated: false });
  });
});

describe("expandSmallDocsToFulltext", () => {
  const chunk = (over: Partial<RetrievedChunk>): RetrievedChunk => ({
    id: "c",
    documentId: "d",
    documentTitle: "T",
    seq: 0,
    content: "块",
    metadata: {},
    similarity: 0.5,
    ...over,
  });

  it("空 chunks → 原样返回", async () => {
    const { downloadFn } = makeDeps({});
    expect(await expandSmallDocsToFulltext(U, [], { downloadFn })).toEqual([]);
    expect(downloadFn).not.toHaveBeenCalled();
  });

  it("小文档整篇回填：合并同文档多块为单个整篇来源，取组内最高相似度", async () => {
    const { downloadFn } = makeDeps({
      files: { "u1/d1.extract.md": "整篇小文档内容" },
    });
    const chunks = [
      chunk({ id: "c1", documentId: "d1", documentTitle: "小文", content: "块A", similarity: 0.6, metadata: { heading: "一" } }),
      chunk({ id: "c2", documentId: "d1", documentTitle: "小文", content: "块B", similarity: 0.9, metadata: { heading: "二" } }),
    ];
    const out = await expandSmallDocsToFulltext(U, chunks, {
      maxDocTokens: 6000,
      downloadFn,
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: "doc:d1",
      documentId: "d1",
      documentTitle: "小文",
      content: "整篇小文档内容",
      similarity: 0.9,
    });
    expect(downloadFn).toHaveBeenCalledWith("u1", "d1");
  });

  it("大文档（整篇超阈值）→ 保留原命中块", async () => {
    const { downloadFn } = makeDeps({
      files: { "u1/d1.extract.md": "甲".repeat(50) },
    });
    const chunks = [chunk({ id: "c1", documentId: "d1", content: "块A" })];
    const out = await expandSmallDocsToFulltext(U, chunks, {
      maxDocTokens: 10,
      downloadFn,
    });
    expect(out).toEqual(chunks);
  });

  it("取不到整篇 md（缺失）→ 保留原命中块降级", async () => {
    const { downloadFn } = makeDeps({ files: {} });
    const chunks = [chunk({ id: "c1", documentId: "d1" })];
    const out = await expandSmallDocsToFulltext(U, chunks, {
      maxDocTokens: 6000,
      downloadFn,
    });
    expect(out).toEqual(chunks);
  });

  it("多文档混合：小的回填、大的保留，顺序不变", async () => {
    const { downloadFn } = makeDeps({
      files: {
        "u1/small.extract.md": "小",
        "u1/big.extract.md": "甲".repeat(100),
      },
    });
    const chunks = [
      chunk({ id: "c1", documentId: "small", documentTitle: "S", similarity: 0.9 }),
      chunk({ id: "c2", documentId: "big", documentTitle: "B", content: "大块", similarity: 0.7 }),
    ];
    const out = await expandSmallDocsToFulltext(U, chunks, {
      maxDocTokens: 50,
      downloadFn,
    });
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: "doc:small", content: "小" });
    expect(out[1]).toMatchObject({ id: "c2", content: "大块" });
  });
});

describe("extractSection", () => {
  const MD = [
    "# 手册",
    "前言一句。",
    "## 消息队列",
    "队列总述。",
    "### 参数默认值",
    "连接数上限为一百。",
    "堆内存四成。",
    "### 告警阈值",
    "磁盘八五告警。",
    "## 对象存储",
    "存储总述。",
  ].join("\n");

  it("叶子节：从标题行到下一个同级标题为止", () => {
    expect(extractSection(MD, ["手册", "消息队列", "参数默认值"])).toBe(
      "### 参数默认值\n连接数上限为一百。\n堆内存四成。",
    );
  });

  it("父级节：子树整体返回（含子小节及其标题行）", () => {
    const s = extractSection(MD, ["手册", "消息队列"]);
    expect(s).toContain("## 消息队列");
    expect(s).toContain("队列总述。");
    expect(s).toContain("### 参数默认值");
    expect(s).toContain("### 告警阈值");
    expect(s).not.toContain("对象存储");
  });

  it("文档末尾的节：捕获到文件结束", () => {
    expect(extractSection(MD, ["手册", "对象存储"])).toBe(
      "## 对象存储\n存储总述。",
    );
  });

  it("路径不存在 / 空路径 → null", () => {
    expect(extractSection(MD, ["手册", "不存在的节"])).toBeNull();
    expect(extractSection(MD, [])).toBeNull();
  });

  it("同名标题在不同父级下按完整路径区分", () => {
    const md = "## 甲\n### 说明\n甲的说明。\n## 乙\n### 说明\n乙的说明。";
    expect(extractSection(md, ["乙", "说明"])).toBe("### 说明\n乙的说明。");
  });
});

describe("expandChunksToSections", () => {
  const chunk = (over: Partial<RetrievedChunk>): RetrievedChunk => ({
    id: "c",
    documentId: "d1",
    documentTitle: "手册",
    seq: 0,
    content: "块",
    metadata: {},
    similarity: 0.5,
    ...over,
  });
  const MD = [
    "# 手册",
    "## 消息队列",
    "### 参数默认值",
    "连接数上限为一百。",
    "堆内存四成。",
    "### 告警阈值",
    "磁盘八五告警。",
  ].join("\n");
  const FILES = { "u1/d1.extract.md": MD };

  it("命中块回填为所在节子树，id 换稳定节键，metadata 为节路径", async () => {
    const { downloadFn } = makeDeps({ files: FILES });
    const path = ["手册", "消息队列", "参数默认值"];
    const out = await expandChunksToSections(
      U,
      [
        chunk({
          id: "c1",
          content: "堆内存四成。",
          metadata: { heading: "参数默认值", headingPath: path },
          similarity: 0.9,
        }),
      ],
      { downloadFn },
    );
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("sec:d1:手册 > 消息队列 > 参数默认值");
    expect(out[0].content).toBe(
      "### 参数默认值\n连接数上限为一百。\n堆内存四成。",
    );
    expect(out[0].metadata.headingPath).toEqual(path);
    expect(out[0].similarity).toBe(0.9);
  });

  it("同节多命中合并为一项：占首位命中的位置，取最高相似度", async () => {
    const { downloadFn } = makeDeps({ files: FILES });
    const path = ["手册", "消息队列", "参数默认值"];
    const other = ["手册", "消息队列", "告警阈值"];
    const out = await expandChunksToSections(
      U,
      [
        chunk({ id: "c1", metadata: { headingPath: path }, similarity: 0.9 }),
        chunk({ id: "c2", metadata: { headingPath: other }, similarity: 0.8 }),
        chunk({ id: "c3", metadata: { headingPath: path }, similarity: 0.7 }),
      ],
      { downloadFn },
    );
    expect(out).toHaveLength(2);
    expect(out[0].id).toBe("sec:d1:手册 > 消息队列 > 参数默认值");
    expect(out[0].similarity).toBe(0.9);
    expect(out[1].id).toBe("sec:d1:手册 > 消息队列 > 告警阈值");
  });

  it("节超阈值 → 保留原命中块", async () => {
    const { downloadFn } = makeDeps({ files: FILES });
    const out = await expandChunksToSections(
      U,
      [chunk({ id: "c1", metadata: { headingPath: ["手册", "消息队列"] } })],
      { maxSectionTokens: 5, downloadFn },
    );
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("c1");
    expect(out[0].content).toBe("块");
  });

  it("md 缺失 / 节找不到 → 保留原命中块；无 headingPath 的项原样透传", async () => {
    const { downloadFn } = makeDeps({ files: {} });
    const passthrough = chunk({ id: "doc:d9", documentId: "d9", metadata: {} });
    const out = await expandChunksToSections(
      U,
      [
        passthrough,
        chunk({ id: "c1", metadata: { headingPath: ["手册", "消息队列"] } }),
      ],
      { downloadFn },
    );
    expect(out.map((c) => c.id)).toEqual(["doc:d9", "c1"]);
    expect(downloadFn).toHaveBeenCalledTimes(1);
  });

  it("mdCache 共享：同文档跨两级回填只下载一次", async () => {
    const { downloadFn } = makeDeps({ files: FILES });
    const mdCache = new Map<string, string>();
    const big = [
      chunk({ id: "c1", metadata: { headingPath: ["手册", "消息队列"] } }),
    ];
    await expandSmallDocsToFulltext(U, big, {
      maxDocTokens: 1,
      mdCache,
      downloadFn,
    });
    await expandChunksToSections(U, big, { mdCache, downloadFn });
    expect(downloadFn).toHaveBeenCalledTimes(1);
  });
});
