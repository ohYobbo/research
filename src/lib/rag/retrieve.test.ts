import { describe, it, expect, vi } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { retrieveChunks } from "./retrieve";

const embedFn = async () => Array(1024).fill(0.1);

interface MockChunkDoc {
  id: string;
  documentId: string;
  documentTitle: string;
  seq: number;
  content: string;
  metadata?: { heading?: string; headingPath?: string[] };
  vector_distance: number;
}

function makeFirestore(opts: {
  globalDocs?: MockChunkDoc[];
  attachDocs?: MockChunkDoc[];
  error?: Error;
}) {
  const calls: Array<{ filters: Array<[string, string, unknown]>; findNearestArgs: Record<string, unknown> }> = [];

  const makeQuery = (filters: Array<[string, string, unknown]>) => ({
    where: (field: string, op: string, val: unknown) =>
      makeQuery([...filters, [field, op, val]]),
    findNearest: (args: Record<string, unknown>) => {
      calls.push({ filters, findNearestArgs: args });
      return {
        get: async () => {
          if (opts.error) throw opts.error;
          const isAttach = filters.some(([f]) => f === "documentId");
          const list = isAttach ? (opts.attachDocs ?? []) : (opts.globalDocs ?? []);
          return {
            docs: list.map((d) => ({
              id: d.id,
              data: () => ({
                documentId: d.documentId,
                documentTitle: d.documentTitle,
                seq: d.seq,
                content: d.content,
                metadata: d.metadata ?? {},
                vector_distance: d.vector_distance,
              }),
            })),
          };
        },
      };
    },
  });

  const collection = vi.fn(() => makeQuery([]));

  return {
    db: { collection } as unknown as Firestore,
    collection,
    calls,
  };
}

describe("retrieveChunks", () => {
  it("空 query 直接返回空，不嵌入也不查库", async () => {
    const { db, collection } = makeFirestore({});
    const embedSpy = vi.fn();
    const out = await retrieveChunks({
      db,
      userId: "u1",
      query: "   ",
      embedFn: embedSpy,
    });
    expect(out).toEqual([]);
    expect(collection).not.toHaveBeenCalled();
    expect(embedSpy).not.toHaveBeenCalled();
  });

  it("嵌入 query 后调用 Firestore findNearest（带 userId/isGlobal/topK/余弦距离阈值）", async () => {
    const { db, calls } = makeFirestore({
      globalDocs: [
        {
          id: "c1",
          documentId: "d1",
          documentTitle: "报告A",
          seq: 0,
          content: "片段一",
          metadata: { heading: "背景" },
          vector_distance: 0.18,
        },
      ],
    });
    const out = await retrieveChunks({
      db,
      userId: "u1",
      query: "什么是 X",
      topK: 3,
      minSimilarity: 0.5,
      embedFn,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].filters).toEqual([
      ["userId", "==", "u1"],
      ["isGlobal", "==", true],
    ]);
    expect(calls[0].findNearestArgs).toMatchObject({
      vectorField: "embedding",
      limit: 3,
      distanceMeasure: "COSINE",
      distanceResultField: "vector_distance",
      distanceThreshold: 0.5,
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: "c1",
      documentId: "d1",
      documentTitle: "报告A",
      seq: 0,
      content: "片段一",
      metadata: { heading: "背景" },
    });
    expect(out[0].similarity).toBeCloseTo(0.82, 5);
  });

  it("查询报错时抛出", async () => {
    const { db } = makeFirestore({ error: new Error("boom") });
    await expect(
      retrieveChunks({ db, userId: "u1", query: "q", embedFn }),
    ).rejects.toThrow(/boom/);
  });

  it("默认 topK/阈值回落 6 / 0.3", async () => {
    const { db, calls } = makeFirestore({});
    await retrieveChunks({ db, userId: "u1", query: "q", embedFn });
    expect(calls[0].findNearestArgs).toMatchObject({
      limit: 6,
      distanceThreshold: 0.7,
    });
  });

  it("传入 docIds 时并行检索全局库 ∪ 本会话附件，并按相似度合并去重", async () => {
    const { db, calls } = makeFirestore({
      globalDocs: [
        {
          id: "c1",
          documentId: "d-global",
          documentTitle: "全局文档",
          seq: 0,
          content: "全局内容",
          vector_distance: 0.25,
        },
      ],
      attachDocs: [
        {
          id: "c2",
          documentId: "d1",
          documentTitle: "附件文档",
          seq: 0,
          content: "附件内容",
          vector_distance: 0.1,
        },
      ],
    });
    const out = await retrieveChunks({
      db,
      userId: "u1",
      query: "q",
      docIds: ["d1", "d2"],
      embedFn,
    });
    expect(calls).toHaveLength(2);
    expect(calls[1].filters).toEqual([
      ["userId", "==", "u1"],
      ["documentId", "in", ["d1", "d2"]],
    ]);
    expect(out.map((c) => c.id)).toEqual(["c2", "c1"]);
  });
});
