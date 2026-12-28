import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { DELETE } from "./route";

// 路由已加 UUID 校验，桩数据统一用合法 UUID
const CONV_ID = "33333333-3333-4333-8333-333333333333";

interface SupaOpts {
  user?: { id: string } | null;
  /** 会话归属核对结果：null = 查不到（非本人或不存在）→ 404 */
  conv?: { id: string } | null;
  docs?: { id: string; storage_path: string | null }[];
  selErr?: { message: string } | null;
  delDocsErr?: { message: string } | null;
  delConvErr?: { message: string } | null;
}

function makeSupabase(opts: SupaOpts = {}) {
  const {
    user = { id: "u1" },
    conv = { id: CONV_ID },
    docs = [{ id: "d1", storage_path: "u1/d1.txt" }],
    selErr = null,
    delDocsErr = null,
    delConvErr = null,
  } = opts;
  const docsEq = vi.fn().mockResolvedValue({ data: docs, error: selErr });
  const delDocsIn = vi.fn().mockResolvedValue({ error: delDocsErr });
  const documentsTable = {
    select: vi.fn(() => ({ eq: docsEq })),
    delete: vi.fn(() => ({ in: delDocsIn })),
  };
  const convSingle = vi.fn().mockResolvedValue({
    data: conv,
    error: conv ? null : { message: "no rows" },
  });
  const delConvEq = vi.fn().mockResolvedValue({ error: delConvErr });
  const conversationsTable = {
    select: vi.fn(() => ({ eq: vi.fn(() => ({ single: convSingle })) })),
    delete: vi.fn(() => ({ eq: delConvEq })),
  };
  const remove = vi.fn().mockResolvedValue({ error: null });
  return {
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) },
    from: vi.fn((t: string) =>
      t === "documents" ? documentsTable : conversationsTable,
    ),
    storage: { from: vi.fn(() => ({ remove })) },
    _delDocsIn: delDocsIn,
    _remove: remove,
    _delConvEq: delConvEq,
    _documentsTable: documentsTable,
  };
}

function del(id: string) {
  return DELETE(
    new Request(`http://localhost/api/conversations/${id}`, { method: "DELETE" }),
    { params: Promise.resolve({ id }) },
  );
}

describe("DELETE /api/conversations/[id]", () => {
  beforeEach(() => mocks.createClient.mockReset());

  it("删会话连带删其附件文档（行 + best-effort 删原文件）后删会话", async () => {
    const supa = makeSupabase({
      docs: [
        { id: "d1", storage_path: "u1/d1.txt" },
        { id: "d2", storage_path: "u1/d2.md" },
      ],
    });
    mocks.createClient.mockResolvedValue(supa);
    const res = await del(CONV_ID);
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
    expect(supa._delDocsIn).toHaveBeenCalledWith("id", ["d1", "d2"]);
    expect(supa._remove).toHaveBeenCalledWith(["u1/d1.txt", "u1/d2.md"]);
    expect(supa._delConvEq).toHaveBeenCalledWith("id", CONV_ID);
  });

  it("会话无附件：不删文档/存储，直接删会话", async () => {
    const supa = makeSupabase({ docs: [] });
    mocks.createClient.mockResolvedValue(supa);
    const res = await del(CONV_ID);
    expect(res.status).toBe(200);
    expect(supa._documentsTable.delete).not.toHaveBeenCalled();
    expect(supa._remove).not.toHaveBeenCalled();
    expect(supa._delConvEq).toHaveBeenCalledWith("id", CONV_ID);
  });

  it("id 非法 UUID → 400，不触库", async () => {
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await del("c1");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("UUID");
    expect(supa.from).not.toHaveBeenCalled();
  });

  it("未登录 → 401", async () => {
    mocks.createClient.mockResolvedValue(makeSupabase({ user: null }));
    expect((await del(CONV_ID)).status).toBe(401);
  });

  it("会话不存在 / 他人会话（RLS 查不到）→ 404，不删任何数据", async () => {
    const supa = makeSupabase({ conv: null });
    mocks.createClient.mockResolvedValue(supa);
    const res = await del(CONV_ID);
    expect(res.status).toBe(404);
    expect(supa._documentsTable.delete).not.toHaveBeenCalled();
    expect(supa._delConvEq).not.toHaveBeenCalled();
  });

  it("删附件文档失败 → 500（统一文案不透传 PG 报错），不删会话", async () => {
    const supa = makeSupabase({ delDocsErr: { message: "db down" } });
    mocks.createClient.mockResolvedValue(supa);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await del(CONV_ID);
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toContain("db down");
    expect(supa._delConvEq).not.toHaveBeenCalled();
  });

  it("删会话失败 → 500", async () => {
    const supa = makeSupabase({ docs: [], delConvErr: { message: "boom" } });
    mocks.createClient.mockResolvedValue(supa);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await del(CONV_ID);
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toContain("boom");
  });
});
