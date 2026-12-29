import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  getServerUser: vi.fn(),
  getAdminDb: vi.fn(),
  deleteObjects: vi.fn(),
  deleteDocumentChunks: vi.fn(),
  updateDocumentChunksScope: vi.fn(),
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
  updateDocumentChunksScope: mocks.updateDocumentChunksScope,
}));

import { DELETE, PATCH } from "./route";

const DOC_ID = "11111111-1111-4111-8111-111111111111";
const CONV_ID = "33333333-3333-4333-8333-333333333333";

interface DbOpts {
  user?: { id: string } | null;
  doc?: { userId: string; storagePath: string | null } | null;
  delErr?: Error;
  updateErr?: Error;
}

function makeDb(opts: DbOpts = {}) {
  const {
    user = { id: "u1" },
    doc = { userId: "u1", storagePath: "u1/d1.txt" },
    delErr,
    updateErr,
  } = opts;

  mocks.getServerUser.mockResolvedValue(user);

  const docGet = vi.fn(async () => ({
    exists: doc !== null,
    id: DOC_ID,
    data: () => doc ?? undefined,
  }));
  const docDelete = vi.fn(async () => {
    if (delErr) throw delErr;
  });
  const docUpdate = vi.fn(async () => {
    if (updateErr) throw updateErr;
  });

  const db = {
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({
        get: docGet,
        delete: docDelete,
        update: docUpdate,
      })),
    })),
  };

  mocks.getAdminDb.mockReturnValue(db);
  return { db, docGet, docDelete, docUpdate };
}

function del(id: string) {
  return DELETE(new Request(`http://localhost/api/documents/${id}`, { method: "DELETE" }), {
    params: Promise.resolve({ id }),
  });
}

function patch(id: string, body: unknown) {
  return PATCH(
    new Request(`http://localhost/api/documents/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

describe("DELETE /api/documents/[id]", () => {
  beforeEach(() => {
    mocks.getServerUser.mockReset();
    mocks.getAdminDb.mockReset();
    mocks.deleteObjects.mockReset().mockResolvedValue(undefined);
    mocks.deleteDocumentChunks.mockReset().mockResolvedValue(undefined);
    mocks.updateDocumentChunksScope.mockReset().mockResolvedValue(undefined);
  });

  it("删文档：删 chunks + 删行 + 删存储文件，返回 ok", async () => {
    const { db, docDelete } = makeDb();
    const res = await del(DOC_ID);
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
    expect(mocks.deleteDocumentChunks).toHaveBeenCalledWith(db, "u1", [DOC_ID]);
    expect(docDelete).toHaveBeenCalledTimes(1);
    expect(mocks.deleteObjects).toHaveBeenCalledWith([
      `u1/${DOC_ID}.extract.md`,
      "u1/d1.txt",
    ]);
  });

  it("越权 storagePath（非本人前缀）不会被传入 deleteObjects", async () => {
    makeDb({ doc: { userId: "u1", storagePath: "other-user/secret.pdf" } });
    const res = await del(DOC_ID);
    expect(res.status).toBe(200);
    expect(mocks.deleteObjects).toHaveBeenCalledWith([`u1/${DOC_ID}.extract.md`]);
  });

  it("id 非法 UUID → 400，不触库", async () => {
    const { db } = makeDb();
    const res = await del("dX");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("UUID");
    expect(db.collection).not.toHaveBeenCalled();
  });

  it("未登录 → 401", async () => {
    makeDb({ user: null });
    expect((await del(DOC_ID)).status).toBe(401);
  });

  it("文档不存在 / 非本人 → 404", async () => {
    makeDb({ doc: null });
    expect((await del(DOC_ID)).status).toBe(404);
    makeDb({ doc: { userId: "u2", storagePath: "u2/d1.txt" } });
    expect((await del(DOC_ID)).status).toBe(404);
  });

  it("删行失败 → 500，不删存储", async () => {
    makeDb({ delErr: new Error("db down") });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await del(DOC_ID);
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toContain("db down");
    expect(mocks.deleteObjects).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/documents/[id]", () => {
  beforeEach(() => {
    mocks.getServerUser.mockReset();
    mocks.getAdminDb.mockReset();
    mocks.updateDocumentChunksScope.mockReset().mockResolvedValue(undefined);
  });

  it("绑定会话：conversationId 字符串 → isGlobal=false 并同步 chunks", async () => {
    const { db, docUpdate } = makeDb();
    const res = await patch(DOC_ID, { conversationId: CONV_ID });
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
    expect(docUpdate).toHaveBeenCalledWith({
      conversationId: CONV_ID,
      isGlobal: false,
    });
    expect(mocks.updateDocumentChunksScope).toHaveBeenCalledWith(
      db,
      "u1",
      DOC_ID,
      false,
    );
  });

  it("存入库：conversationId 为 null → isGlobal=true 并同步 chunks", async () => {
    const { db, docUpdate } = makeDb();
    const res = await patch(DOC_ID, { conversationId: null });
    expect(res.status).toBe(200);
    expect(docUpdate).toHaveBeenCalledWith({
      conversationId: null,
      isGlobal: true,
    });
    expect(mocks.updateDocumentChunksScope).toHaveBeenCalledWith(
      db,
      "u1",
      DOC_ID,
      true,
    );
  });

  it("未登录 → 401", async () => {
    makeDb({ user: null });
    expect((await patch(DOC_ID, { conversationId: null })).status).toBe(401);
  });

  it("文档 id 非法 UUID → 400，不触库", async () => {
    const { db } = makeDb();
    const res = await patch("dX", { conversationId: null });
    expect(res.status).toBe(400);
    expect(db.collection).not.toHaveBeenCalled();
  });

  it("conversationId 非法（数字/非 UUID）→ 400", async () => {
    const { docUpdate } = makeDb();
    expect((await patch(DOC_ID, { conversationId: 123 })).status).toBe(400);
    expect((await patch(DOC_ID, { conversationId: "conv1" })).status).toBe(400);
    expect(docUpdate).not.toHaveBeenCalled();
  });

  it("他人文档 / 不存在 → 404", async () => {
    makeDb({ doc: { userId: "u2", storagePath: "u2/x.txt" } });
    expect((await patch(DOC_ID, { conversationId: null })).status).toBe(404);
  });

  it("update 失败 → 500，不透传底层报错", async () => {
    makeDb({ updateErr: new Error("db down") });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await patch(DOC_ID, { conversationId: CONV_ID });
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toContain("db down");
  });
});
