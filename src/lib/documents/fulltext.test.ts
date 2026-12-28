import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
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
  chunk_count: number;
}

function makeSupabase(opts: {
  docs?: DocRow[] | null;
  queryError?: unknown;
  files?: Record<string, string>;
}) {
  const eq2 = vi
    .fn()
    .mockResolvedValue({ data: opts.docs ?? [], error: opts.queryError ?? null });
  const eq1 = vi.fn(() => ({ eq: eq2 }));
  const inFn = vi.fn(() => ({ eq: eq1 }));
  const select = vi.fn(() => ({ in: inFn }));
  const from = vi.fn(() => ({ select }));
  const download = vi.fn((path: string) => {
    const content = opts.files?.[path];
    if (content === undefined) {
      return Promise.resolve({ data: null, error: { message: "not found" } });
    }
    return Promise.resolve({ data: { text: async () => content }, error: null });
  });
  const storageFrom = vi.fn(() => ({ download }));
  const client = {
    from,
    storage: { from: storageFrom },
  } as unknown as SupabaseClient;
  return { client, from, download };
}

const U = "u1";

describe("loadFulltextAttachments", () => {
  it("空 docIds → 直接返回空，不查库", async () => {
    const { client, from } = makeSupabase({});
    const r = await loadFulltextAttachments(client, U, []);
    expect(r).toEqual({ docs: [], omittedTitles: [], truncated: false });
    expect(from).not.toHaveBeenCalled();
  });

  it("只取未入 RAG（chunk_count=0）的文档，读派生 md 全文", async () => {
    const { client, download } = makeSupabase({
      docs: [
        { id: "d1", title: "便签", chunk_count: 0 },
        { id: "d2", title: "大报告", chunk_count: 5 }, // 已入 RAG → 跳过
      ],
      files: { "u1/d1.extract.md": "# 便签\n很短的内容" },
    });
    const r = await loadFulltextAttachments(client, U, ["d1", "d2"]);
    expect(r.docs).toEqual([
      { docId: "d1", title: "便签", markdown: "# 便签\n很短的内容", clipped: false },
    ]);
    expect(r.omittedTitles).toEqual([]);
    expect(r.truncated).toBe(false);
    // 只下载了 d1 的派生 md（d2 走 RAG 不下载）
    expect(download).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledWith("u1/d1.extract.md");
  });

  it("派生文件缺失 → 跳过该文档，不打断也不计入省略", async () => {
    const { client } = makeSupabase({
      docs: [{ id: "d1", title: "T", chunk_count: 0 }],
      files: {}, // 无文件
    });
    const r = await loadFulltextAttachments(client, U, ["d1"]);
    expect(r).toEqual({ docs: [], omittedTitles: [], truncated: false });
  });

  it("空白 markdown → 跳过", async () => {
    const { client } = makeSupabase({
      docs: [{ id: "d1", title: "T", chunk_count: 0 }],
      files: { "u1/d1.extract.md": "   \n  " },
    });
    const r = await loadFulltextAttachments(client, U, ["d1"]);
    expect(r.docs).toEqual([]);
  });

  it("超累计预算、剩余额度充足 → 末篇按 token 截断并标 clipped", async () => {
    const { client } = makeSupabase({
      docs: [
        { id: "d1", title: "A", chunk_count: 0 },
        { id: "d2", title: "B", chunk_count: 0 },
      ],
      files: {
        // CJK 约 1 token/字，便于按 token 预算精确断言
        "u1/d1.extract.md": "甲".repeat(80), // 80 token
        "u1/d2.extract.md": "乙".repeat(500), // 500 token
      },
    });
    const r = await loadFulltextAttachments(client, U, ["d1", "d2"], {
      maxTotalTokens: 300,
    });
    expect(r.truncated).toBe(true);
    expect(r.omittedTitles).toEqual([]);
    expect(r.docs).toHaveLength(2);
    expect(r.docs[0]).toMatchObject({ markdown: "甲".repeat(80), clipped: false });
    // 剩余额度 300-80=220 token → 截断到 220 字符，标 clipped
    expect(r.docs[1].clipped).toBe(true);
    expect(r.docs[1].markdown).toHaveLength(220);
  });

  it("超预算且剩余额度过小（<100 token）→ 末篇整篇省略并点名", async () => {
    const { client } = makeSupabase({
      docs: [
        { id: "d1", title: "A", chunk_count: 0 },
        { id: "d2", title: "B", chunk_count: 0 },
      ],
      files: {
        "u1/d1.extract.md": "甲".repeat(90), // 90 token
        "u1/d2.extract.md": "乙".repeat(70), // 70 token；90+70>150 且 remain=60<100
      },
    });
    const r = await loadFulltextAttachments(client, U, ["d1", "d2"], {
      maxTotalTokens: 150,
    });
    expect(r.truncated).toBe(true);
    expect(r.docs).toHaveLength(1);
    expect(r.docs[0].markdown).toHaveLength(90);
    // 不再静默丢弃——被省略的文档点名返回
    expect(r.omittedTitles).toEqual(["B"]);
  });

  it("预算耗尽后其余候选一律点名省略（不再静默 break）", async () => {
    const { client } = makeSupabase({
      docs: [
        { id: "d1", title: "A", chunk_count: 0 },
        { id: "d2", title: "B", chunk_count: 0 },
        { id: "d3", title: "C", chunk_count: 0 },
      ],
      files: {
        "u1/d1.extract.md": "甲".repeat(200), // 200>150 → 截断触发预算耗尽
        "u1/d2.extract.md": "乙".repeat(10),
        "u1/d3.extract.md": "丙".repeat(10),
      },
    });
    const r = await loadFulltextAttachments(client, U, ["d1", "d2", "d3"], {
      maxTotalTokens: 150,
    });
    expect(r.docs).toHaveLength(1);
    expect(r.docs[0].clipped).toBe(true);
    expect(r.docs[0].markdown).toHaveLength(150);
    expect(r.omittedTitles).toEqual(["B", "C"]);
    expect(r.truncated).toBe(true);
  });

  it("查询失败 → 降级为空，不抛错", async () => {
    const { client } = makeSupabase({
      queryError: { message: "db down" },
      docs: null,
    });
    const r = await loadFulltextAttachments(client, U, ["d1"]);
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
    const { client, download } = makeSupabase({});
    expect(await expandSmallDocsToFulltext(client, U, [])).toEqual([]);
    expect(download).not.toHaveBeenCalled();
  });

  it("小文档整篇回填：合并同文档多块为单个整篇来源，取组内最高相似度", async () => {
    const { client, download } = makeSupabase({
      files: { "u1/d1.extract.md": "整篇小文档内容" },
    });
    const chunks = [
      chunk({ id: "c1", documentId: "d1", documentTitle: "小文", content: "块A", similarity: 0.6, metadata: { heading: "一" } }),
      chunk({ id: "c2", documentId: "d1", documentTitle: "小文", content: "块B", similarity: 0.9, metadata: { heading: "二" } }),
    ];
    const out = await expandSmallDocsToFulltext(client, U, chunks, {
      maxDocTokens: 6000,
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: "doc:d1",
      documentId: "d1",
      documentTitle: "小文",
      content: "整篇小文档内容",
      similarity: 0.9,
    });
    expect(download).toHaveBeenCalledWith("u1/d1.extract.md");
  });

  it("大文档（整篇超阈值）→ 保留原命中块", async () => {
    const { client } = makeSupabase({
      files: { "u1/d1.extract.md": "甲".repeat(50) }, // 50 token
    });
    const chunks = [chunk({ id: "c1", documentId: "d1", content: "块A" })];
    const out = await expandSmallDocsToFulltext(client, U, chunks, {
      maxDocTokens: 10,
    });
    expect(out).toEqual(chunks);
  });

  it("取不到整篇 md（缺失）→ 保留原命中块降级", async () => {
    const { client } = makeSupabase({ files: {} });
    const chunks = [chunk({ id: "c1", documentId: "d1" })];
    const out = await expandSmallDocsToFulltext(client, U, chunks, {
      maxDocTokens: 6000,
    });
    expect(out).toEqual(chunks);
  });

  it("多文档混合：小的回填、大的保留，顺序不变", async () => {
    const { client } = makeSupabase({
      files: {
        "u1/small.extract.md": "小",
        "u1/big.extract.md": "甲".repeat(100), // 100 token
      },
    });
    const chunks = [
      chunk({ id: "c1", documentId: "small", documentTitle: "S", similarity: 0.9 }),
      chunk({ id: "c2", documentId: "big", documentTitle: "B", content: "大块", similarity: 0.7 }),
    ];
    const out = await expandSmallDocsToFulltext(client, U, chunks, {
      maxDocTokens: 50,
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
    const { client } = makeSupabase({ files: FILES });
    const path = ["手册", "消息队列", "参数默认值"];
    const out = await expandChunksToSections(client, U, [
      chunk({
        id: "c1",
        content: "堆内存四成。",
        metadata: { heading: "参数默认值", headingPath: path },
        similarity: 0.9,
      }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("sec:d1:手册 > 消息队列 > 参数默认值");
    expect(out[0].content).toBe(
      "### 参数默认值\n连接数上限为一百。\n堆内存四成。",
    );
    expect(out[0].metadata.headingPath).toEqual(path);
    expect(out[0].similarity).toBe(0.9);
  });

  it("同节多命中合并为一项：占首位命中的位置，取最高相似度", async () => {
    const { client } = makeSupabase({ files: FILES });
    const path = ["手册", "消息队列", "参数默认值"];
    const other = ["手册", "消息队列", "告警阈值"];
    const out = await expandChunksToSections(client, U, [
      chunk({ id: "c1", metadata: { headingPath: path }, similarity: 0.9 }),
      chunk({ id: "c2", metadata: { headingPath: other }, similarity: 0.8 }),
      chunk({ id: "c3", metadata: { headingPath: path }, similarity: 0.7 }),
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].id).toBe("sec:d1:手册 > 消息队列 > 参数默认值");
    expect(out[0].similarity).toBe(0.9);
    expect(out[1].id).toBe("sec:d1:手册 > 消息队列 > 告警阈值");
  });

  it("节超阈值 → 保留原命中块", async () => {
    const { client } = makeSupabase({ files: FILES });
    const out = await expandChunksToSections(
      client,
      U,
      [chunk({ id: "c1", metadata: { headingPath: ["手册", "消息队列"] } })],
      { maxSectionTokens: 5 },
    );
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("c1");
    expect(out[0].content).toBe("块");
  });

  it("md 缺失 / 节找不到 → 保留原命中块；无 headingPath 的项原样透传", async () => {
    const { client, download } = makeSupabase({ files: {} });
    const passthrough = chunk({ id: "doc:d9", documentId: "d9", metadata: {} });
    const out = await expandChunksToSections(client, U, [
      passthrough,
      chunk({ id: "c1", metadata: { headingPath: ["手册", "消息队列"] } }),
    ]);
    expect(out.map((c) => c.id)).toEqual(["doc:d9", "c1"]);
    // 只有带 headingPath 的文档触发下载
    expect(download).toHaveBeenCalledTimes(1);
  });

  it("mdCache 共享：同文档跨两级回填只下载一次", async () => {
    const { client, download } = makeSupabase({ files: FILES });
    const mdCache = new Map<string, string>();
    const big = [
      chunk({ id: "c1", metadata: { headingPath: ["手册", "消息队列"] } }),
    ];
    // 第一级：小文档整篇回填（本例 md 超小阈值走大文档分支，仅触发下载进缓存）
    await expandSmallDocsToFulltext(client, U, big, {
      maxDocTokens: 1,
      mdCache,
    });
    await expandChunksToSections(client, U, big, { mdCache });
    expect(download).toHaveBeenCalledTimes(1);
  });
});
