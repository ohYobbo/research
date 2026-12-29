import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  getServerUser: vi.fn(),
  getAdminDb: vi.fn(),
  deleteObjects: vi.fn(),
  deleteDocumentChunks: vi.fn(),
}));

vi.mock("@/lib/firebase/admin", () => ({
  getServerUser: mocks.getServerUser,
  getAdminDb: mocks.getAdminDb,
}));
vi.mock("@/lib/storage/gcs", () => ({
  deleteObjects: mocks.deleteObjects,
}));
vi.mock("@/lib/documents/store", () => ({
  deleteDocumentChunks: mocks.deleteDocumentChunks,
}));

import { DELETE } from "./route";

const CONV_ID = "33333333-3333-4333-8333-333333333333";

interface DbOpts {
  user?: { id: string } | null;
  convOwner?: string | null;
  docs?: { id: string; storagePath: string | null }[];
  selErr?: Error;
  delDocsErr?: Error;
  delConvErr?: Error;
}

function makeDb(opts: DbOpts = {}) {
  const {
    user = { id: "u1" },
    convOwner = "u1",
    docs = [{ id: "d1", storagePath: "u1/d1.txt" }],
    selErr,
    delDocsErr,
    delConvErr,
  } = opts;

  mocks.getServerUser.mockResolvedValue(user);

  const convDelete = vi.fn(async () => {
    if (delConvErr) throw delConvErr;
  });
  const batchDelete = vi.fn();
  const batchCommit = vi.fn(async () => {
    if (delDocsErr) throw delDocsErr;
  });

  const db = {
    collection: vi.fn((name: string) => {
      if (name === "conversations") {
        return {
          doc: vi.fn(() => ({
            get: vi.fn(async () => ({
              exists: convOwner !== null,
              id: CONV_ID,
              data: () => (convOwner ? { userId: convOwner } : undefined),
            })),
            delete: convDelete,
          })),
        };
      }
      const query = {
        where: () => query,
        get: vi.fn(async () => {
          if (selErr) throw selErr;
          return {
            empty: docs.length === 0,
            docs: docs.map((d) => ({
              id: d.id,
              ref: { id: d.id },
              data: () => ({ storagePath: d.storagePath }),
            })),
          };
        }),
      };
      return query;
    }),
    batch: () => ({ delete: batchDelete, commit: batchCommit }),
  };

  mocks.getAdminDb.mockReturnValue(db);
  return { db, convDelete, batchDelete, batchCommit };
}

function del(id: string) {
  return DELETE(
    new Request(`http://localhost/api/conversations/${id}`, { method: "DELETE" }),
    { params: Promise.resolve({ id }) },
  );
}

describe("DELETE /api/conversations/[id]", () => {
  beforeEach(() => {
    mocks.getServerUser.mockReset();
    mocks.getAdminDb.mockReset();
    mocks.deleteObjects.mockReset().mockResolvedValue(undefined);
    mocks.deleteDocumentChunks.mockReset().mockResolvedValue(undefined);
  });

  it("删会话连带删其附件文档（chunks + documents + GCS）后删会话", async () => {
    const { db, convDelete, batchDelete } = makeDb({
      docs: [
        { id: "d1", storagePath: "u1/d1.txt" },
        { id: "d2", storagePath: "u1/d2.md" },
      ],
    });
    const res = await del(CONV_ID);
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
    expect(mocks.deleteDocumentChunks).toHaveBeenCalledWith(db, "u1", ["d1", "d2"]);
    expect(batchDelete).toHaveBeenCalledTimes(2);
    expect(mocks.deleteObjects).toHaveBeenCalledWith([
      "u1/d1.txt",
      "u1/d1.extract.md",
      "u1/d2.md",
      "u1/d2.extract.md",
    ]);
    expect(convDelete).toHaveBeenCalledTimes(1);
  });

  it("会话无附件：不删文档/存储，直接删会话", async () => {
    const { convDelete, batchCommit } = makeDb({ docs: [] });
    const res = await del(CONV_ID);
    expect(res.status).toBe(200);
    expect(batchCommit).not.toHaveBeenCalled();
    expect(mocks.deleteObjects).not.toHaveBeenCalled();
    expect(convDelete).toHaveBeenCalledTimes(1);
  });

  it("id 非法 UUID → 400，不触库", async () => {
    const { db } = makeDb();
    const res = await del("c1");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("UUID");
    expect(db.collection).not.toHaveBeenCalled();
  });

  it("未登录 → 401", async () => {
    makeDb({ user: null });
    expect((await del(CONV_ID)).status).toBe(401);
  });

  it("会话不存在 / 他人会话 → 404，不删任何数据", async () => {
    const { convDelete, batchCommit } = makeDb({ convOwner: "u2" });
    const res = await del(CONV_ID);
    expect(res.status).toBe(404);
    expect(batchCommit).not.toHaveBeenCalled();
    expect(convDelete).not.toHaveBeenCalled();
  });

  it("删附件文档失败 → 500，不删会话", async () => {
    const { convDelete } = makeDb({ delDocsErr: new Error("db down") });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await del(CONV_ID);
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toContain("db down");
    expect(convDelete).not.toHaveBeenCalled();
  });

  it("删会话失败 → 500", async () => {
    makeDb({ docs: [], delConvErr: new Error("boom") });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await del(CONV_ID);
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toContain("boom");
  });
});
