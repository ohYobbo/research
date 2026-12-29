import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Firestore } from "firebase-admin/firestore";

const deleteObjectsMock = vi.fn(async (_paths: readonly string[]) => {});
const deleteDocumentChunksMock = vi.fn(async (..._args: unknown[]) => {});

vi.mock("@/lib/storage/gcs", () => ({
  deleteObjects: (paths: readonly string[]) => deleteObjectsMock(paths),
}));
vi.mock("./store", () => ({
  deleteDocumentChunks: (...args: unknown[]) => deleteDocumentChunksMock(...args),
}));

import { sweepOrphanAttachments } from "./orphans";

interface Doc {
  id: string;
  storagePath: string | null;
  conversationId: string;
}

interface Opts {
  docs?: Doc[];
  docsErr?: Error;
  aliveConvIds?: string[];
  convErr?: Error;
  delErr?: Error;
}

function makeFirestore(opts: Opts = {}) {
  const { docs = [], docsErr, aliveConvIds = [], convErr, delErr } = opts;
  const whereCalls: Array<[string, string, unknown]> = [];
  const batchDelete = vi.fn();
  const batchCommit = vi.fn(async () => {
    if (delErr) throw delErr;
  });

  const getAll = vi.fn(async (...refs: Array<{ id: string }>) => {
    if (convErr) throw convErr;
    const aliveSet = new Set(aliveConvIds);
    return refs.map((r) => ({
      id: r.id,
      exists: aliveSet.has(r.id),
      data: () => (aliveSet.has(r.id) ? { userId: "u1" } : undefined),
    }));
  });

  const collection = vi.fn((name: string) => {
    if (name === "conversations") {
      return { doc: (id: string) => ({ id }) };
    }
    const query = {
      where: (f: string, op: string, v: unknown) => {
        whereCalls.push([f, op, v]);
        return query;
      },
      get: async () => {
        if (docsErr) throw docsErr;
        return {
          empty: docs.length === 0,
          docs: docs.map((d) => ({
            id: d.id,
            ref: { id: d.id },
            data: () => ({
              storagePath: d.storagePath,
              conversationId: d.conversationId,
            }),
          })),
        };
      },
    };
    return query;
  });

  const db = {
    collection,
    getAll,
    batch: () => ({ delete: batchDelete, commit: batchCommit }),
  } as unknown as Firestore;

  return { db, whereCalls, getAll, batchDelete, batchCommit };
}

const CONV_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONV_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("sweepOrphanAttachments", () => {
  beforeEach(() => {
    deleteObjectsMock.mockClear();
    deleteDocumentChunksMock.mockClear();
  });

  it("无候选 → 0，不查会话不删数据", async () => {
    const { db, getAll, batchCommit } = makeFirestore({ docs: [] });
    expect(await sweepOrphanAttachments(db, "u1")).toBe(0);
    expect(getAll).not.toHaveBeenCalled();
    expect(batchCommit).not.toHaveBeenCalled();
  });

  it("候选的会话都还在 → 0，不删", async () => {
    const { db, batchCommit } = makeFirestore({
      docs: [{ id: "d1", storagePath: "u1/d1.txt", conversationId: CONV_A }],
      aliveConvIds: [CONV_A],
    });
    expect(await sweepOrphanAttachments(db, "u1")).toBe(0);
    expect(batchCommit).not.toHaveBeenCalled();
  });

  it("清理孤儿：删 chunks + 删文档 + 删自己前缀的 GCS 文件；存活会话不动", async () => {
    const { db, batchDelete } = makeFirestore({
      docs: [
        { id: "d1", storagePath: "u1/d1.txt", conversationId: CONV_A },
        { id: "d2", storagePath: null, conversationId: CONV_A },
        { id: "d3", storagePath: "u1/d3.md", conversationId: CONV_B },
      ],
      aliveConvIds: [CONV_B],
    });
    expect(await sweepOrphanAttachments(db, "u1")).toBe(2);
    expect(deleteDocumentChunksMock).toHaveBeenCalledWith(db, "u1", ["d1", "d2"]);
    expect(batchDelete).toHaveBeenCalledTimes(2);
    expect(deleteObjectsMock).toHaveBeenCalledWith([
      "u1/d1.txt",
      "u1/d1.extract.md",
      "u1/d2.extract.md",
    ]);
  });

  it("候选查询按 userId + isGlobal=false + 超过保护期过滤", async () => {
    const { db, whereCalls } = makeFirestore({ docs: [] });
    await sweepOrphanAttachments(db, "u1");
    expect(whereCalls).toEqual([
      ["userId", "==", "u1"],
      ["isGlobal", "==", false],
      ["createdAt", "<", expect.any(String)],
    ]);
  });

  it("删行失败 → 0，不动存储（best-effort 不抛）", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db } = makeFirestore({
      docs: [{ id: "d1", storagePath: "u1/d1.txt", conversationId: CONV_A }],
      aliveConvIds: [],
      delErr: new Error("db down"),
    });
    expect(await sweepOrphanAttachments(db, "u1")).toBe(0);
    expect(deleteObjectsMock).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it("候选/会话查询报错 → 0（降级不打断调用方）", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = makeFirestore({ docsErr: new Error("boom") });
    expect(await sweepOrphanAttachments(a.db, "u1")).toBe(0);
    const b = makeFirestore({
      docs: [{ id: "d1", storagePath: null, conversationId: CONV_A }],
      convErr: new Error("boom"),
    });
    expect(await sweepOrphanAttachments(b.db, "u1")).toBe(0);
    expect(b.batchCommit).not.toHaveBeenCalled();
    errSpy.mockRestore();
  });
});
