import { describe, it, expect, vi } from "vitest";
import { ingestDocument } from "./ingest";

// 桩嵌入：每段返回一个小向量（维度不在 ingest 校验，故用 4 维即可）
const embedFn = async (texts: string[]) => texts.map(() => [0.1, 0.2, 0.3, 0.4]);

describe("ingestDocument", () => {
  it("分块→嵌入→插入片段，返回 chunkCount", async () => {
    const insertChunks = vi.fn().mockResolvedValue({ error: null });
    const { chunkCount } = await ingestDocument({
      userId: "u1",
      documentId: "d1",
      text: "第一句。第二句。第三句。",
      insertChunks,
      embedFn,
      chunkOpts: { maxTokens: 6, overlap: 0 },
    });
    expect(chunkCount).toBeGreaterThan(0);
    expect(insertChunks).toHaveBeenCalledTimes(1);
    const rows = insertChunks.mock.calls[0][0];
    expect(rows).toHaveLength(chunkCount);
    // 每行带正确的归属与向量、顺序
    for (let i = 0; i < rows.length; i++) {
      expect(rows[i]).toMatchObject({
        document_id: "d1",
        user_id: "u1",
        seq: i,
      });
      expect(rows[i].embedding).toEqual([0.1, 0.2, 0.3, 0.4]);
      expect(typeof rows[i].content_hash).toBe("string");
      expect(rows[i].content_hash.length).toBeGreaterThan(0);
    }
  });

  it("嵌入与 hash 口径是 embeddingText（面包屑前缀）；content 存原文", async () => {
    const insertChunks = vi.fn().mockResolvedValue({ error: null });
    const embedSpy = vi.fn(async (texts: string[]) =>
      texts.map(() => [0.1, 0.2]),
    );
    await ingestDocument({
      userId: "u1",
      documentId: "d1",
      text: "# 手册\n## 消息队列\n连接数上限为一百。",
      insertChunks,
      embedFn: embedSpy,
    });
    // 送嵌入的是面包屑 + 原文
    expect(embedSpy.mock.calls[0][0][0]).toBe(
      "手册 > 消息队列\n连接数上限为一百。",
    );
    const row = insertChunks.mock.calls[0][0][0];
    expect(row.content).toBe("连接数上限为一百。");
    expect(row.metadata.headingPath).toEqual(["手册", "消息队列"]);
    expect(row.metadata.heading).toBe("消息队列");
  });

  it("空文本：不嵌入不插入，chunkCount 为 0", async () => {
    const insertChunks = vi.fn();
    const embedSpy = vi.fn();
    const { chunkCount } = await ingestDocument({
      userId: "u1",
      documentId: "d1",
      text: "   \n  ",
      insertChunks,
      embedFn: embedSpy,
    });
    expect(chunkCount).toBe(0);
    expect(embedSpy).not.toHaveBeenCalled();
    expect(insertChunks).not.toHaveBeenCalled();
  });

  it("嵌入数量与分块数不符时抛错（不写库）", async () => {
    const insertChunks = vi.fn();
    await expect(
      ingestDocument({
        userId: "u1",
        documentId: "d1",
        text: "第一句。第二句。",
        insertChunks,
        embedFn: async () => [[0.1, 0.2]], // 只返回 1 个，但有多段
        chunkOpts: { maxTokens: 4, overlap: 0 },
      }),
    ).rejects.toThrow(/不符/);
    expect(insertChunks).not.toHaveBeenCalled();
  });

  it("插入报错时抛出", async () => {
    const insertChunks = vi.fn().mockResolvedValue({ error: { message: "db down" } });
    await expect(
      ingestDocument({
        userId: "u1",
        documentId: "d1",
        text: "一句话。",
        insertChunks,
        embedFn,
      }),
    ).rejects.toThrow(/db down/);
  });

  it("嵌入复用：hash 全命中 → 不调嵌入接口，行向量取自查得的历史向量", async () => {
    const insertChunks = vi.fn().mockResolvedValue({ error: null });
    const embedSpy = vi.fn();
    const reused = [9, 9, 9, 9];
    const { chunkCount, reusedCount } = await ingestDocument({
      userId: "u1",
      documentId: "d1",
      text: "一句话。",
      insertChunks,
      embedFn: embedSpy,
      // 对任何 hash 都返回同一历史向量（本文只有一块）
      lookupEmbeddings: async (hashes) => new Map(hashes.map((h) => [h, reused])),
    });
    expect(chunkCount).toBe(1);
    expect(reusedCount).toBe(1);
    expect(embedSpy).not.toHaveBeenCalled();
    expect(insertChunks.mock.calls[0][0][0].embedding).toEqual(reused);
  });

  it("嵌入复用：部分命中 → 只嵌入未命中的分块，命中/未命中向量各归各位", async () => {
    const insertChunks = vi.fn().mockResolvedValue({ error: null });
    const embedSpy = vi.fn(async (texts: string[]) =>
      texts.map(() => [0.5, 0.5, 0.5, 0.5]),
    );
    const reused = [9, 9, 9, 9];
    let hitHash = "";
    const { chunkCount, reusedCount } = await ingestDocument({
      userId: "u1",
      documentId: "d1",
      text: "第一句。第二句。第三句。",
      insertChunks,
      embedFn: embedSpy,
      chunkOpts: { maxTokens: 6, overlap: 0 },
      // 只命中第一个 hash
      lookupEmbeddings: async (hashes) => {
        hitHash = hashes[0];
        return new Map([[hashes[0], reused]]);
      },
    });
    expect(chunkCount).toBeGreaterThan(1);
    expect(reusedCount).toBe(1);
    // 只对未命中的分块调了嵌入
    expect(embedSpy).toHaveBeenCalledTimes(1);
    expect(embedSpy.mock.calls[0][0]).toHaveLength(chunkCount - 1);
    const rows = insertChunks.mock.calls[0][0] as Array<{
      content_hash: string;
      embedding: number[];
    }>;
    for (const row of rows) {
      expect(row.embedding).toEqual(
        row.content_hash === hitHash ? reused : [0.5, 0.5, 0.5, 0.5],
      );
    }
  });

  it("嵌入复用：lookup 抛错 → 降级为全量嵌入，不影响写入", async () => {
    const insertChunks = vi.fn().mockResolvedValue({ error: null });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { chunkCount, reusedCount } = await ingestDocument({
      userId: "u1",
      documentId: "d1",
      text: "一句话。",
      insertChunks,
      embedFn,
      lookupEmbeddings: async () => {
        throw new Error("lookup down");
      },
    });
    errSpy.mockRestore();
    expect(chunkCount).toBe(1);
    expect(reusedCount).toBe(0);
    expect(insertChunks).toHaveBeenCalledTimes(1);
  });
});
