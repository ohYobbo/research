import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { DELETE, PATCH } from "./route";

// 路由已加 UUID 校验，桩数据统一用合法 UUID
const DOC_ID = "11111111-1111-4111-8111-111111111111";
const CONV_ID = "33333333-3333-4333-8333-333333333333";

interface SupaOpts {
  user?: { id: string } | null;
  doc?: { storage_path: string } | null;
  selErr?: { message: string } | null;
  delErr?: { message: string } | null;
  /** PATCH 更新命中的行（RLS 过滤他人/不存在 id 时为空数组） */
  updatedRows?: { id: string }[];
  updateErr?: { message: string } | null;
}

function makeSupabase(opts: SupaOpts = {}) {
  const {
    user = { id: "u1" },
    doc = { storage_path: "u1/d1.txt" },
    selErr = null,
    delErr = null,
    updatedRows = [{ id: DOC_ID }],
    updateErr = null,
  } = opts;
  const single = vi.fn().mockResolvedValue({ data: doc, error: selErr });
  const deleteEq = vi.fn().mockResolvedValue({ error: delErr });
  // PATCH 链：update().eq().select() → { data: rows, error }
  const updateSelect = vi
    .fn()
    .mockResolvedValue({ data: updateErr ? null : updatedRows, error: updateErr });
  const updateEq = vi.fn(() => ({ select: updateSelect }));
  const update = vi.fn(() => ({ eq: updateEq }));
  const docsTable = {
    select: vi.fn(() => ({ eq: vi.fn(() => ({ single })) })),
    delete: vi.fn(() => ({ eq: deleteEq })),
    update,
  };
  const remove = vi.fn().mockResolvedValue({ error: null });
  return {
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) },
    from: vi.fn(() => docsTable),
    storage: { from: vi.fn(() => ({ remove })) },
    _deleteEq: deleteEq,
    _update: update,
    _updateEq: updateEq,
    _remove: remove,
  };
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
  beforeEach(() => mocks.createClient.mockReset());

  it("删文档：删行 + best-effort 删存储原文件，返回 ok", async () => {
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await del(DOC_ID);
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
    expect(supa._deleteEq).toHaveBeenCalledWith("id", DOC_ID);
    // 连带删原文件 + 派生 markdown（extract.md 按约定推导）
    expect(supa._remove).toHaveBeenCalledWith([
      `u1/${DOC_ID}.extract.md`,
      "u1/d1.txt",
    ]);
  });

  it("id 非法 UUID → 400，不触库", async () => {
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await del("dX");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("UUID");
    expect(supa.from).not.toHaveBeenCalled();
  });

  it("未登录 → 401", async () => {
    mocks.createClient.mockResolvedValue(makeSupabase({ user: null }));
    const res = await del(DOC_ID);
    expect(res.status).toBe(401);
  });

  it("文档不存在 → 404", async () => {
    mocks.createClient.mockResolvedValue(
      makeSupabase({ doc: null, selErr: { message: "no rows" } }),
    );
    const res = await del(DOC_ID);
    expect(res.status).toBe(404);
  });

  it("删行失败 → 500（统一文案不透传 PG 报错），不删存储", async () => {
    const supa = makeSupabase({ delErr: { message: "db down" } });
    mocks.createClient.mockResolvedValue(supa);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await del(DOC_ID);
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).not.toContain("db down");
    // 删行失败则不应再去删存储
    expect(supa._remove).not.toHaveBeenCalled();
  });
});

describe("PATCH /api/documents/[id]", () => {
  beforeEach(() => mocks.createClient.mockReset());

  it("绑定会话：conversationId 字符串 → update conversation_id", async () => {
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await patch(DOC_ID, { conversationId: CONV_ID });
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
    expect(supa._update).toHaveBeenCalledWith({ conversation_id: CONV_ID });
    expect(supa._updateEq).toHaveBeenCalledWith("id", DOC_ID);
  });

  it("存入库：conversationId 为 null → 清空 conversation_id", async () => {
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await patch(DOC_ID, { conversationId: null });
    expect(res.status).toBe(200);
    expect(supa._update).toHaveBeenCalledWith({ conversation_id: null });
  });

  it("未登录 → 401", async () => {
    mocks.createClient.mockResolvedValue(makeSupabase({ user: null }));
    const res = await patch(DOC_ID, { conversationId: null });
    expect(res.status).toBe(401);
  });

  it("文档 id 非法 UUID → 400，不触库", async () => {
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await patch("dX", { conversationId: null });
    expect(res.status).toBe(400);
    expect(supa.from).not.toHaveBeenCalled();
  });

  it("conversationId 非法（数字）→ 400", async () => {
    mocks.createClient.mockResolvedValue(makeSupabase());
    const res = await patch(DOC_ID, { conversationId: 123 });
    expect(res.status).toBe(400);
  });

  it("conversationId 非法 UUID 字符串 → 400，不触库", async () => {
    const supa = makeSupabase();
    mocks.createClient.mockResolvedValue(supa);
    const res = await patch(DOC_ID, { conversationId: "conv1" });
    expect(res.status).toBe(400);
    expect(supa._update).not.toHaveBeenCalled();
  });

  it("更新 0 行命中（他人文档 / 不存在，RLS 静默过滤）→ 404 而非 ok:true", async () => {
    const supa = makeSupabase({ updatedRows: [] });
    mocks.createClient.mockResolvedValue(supa);
    const res = await patch(DOC_ID, { conversationId: null });
    expect(res.status).toBe(404);
  });

  it("update 失败 → 500，统一文案不透传 PG 报错", async () => {
    const supa = makeSupabase({ updateErr: { message: "db down" } });
    mocks.createClient.mockResolvedValue(supa);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await patch(DOC_ID, { conversationId: CONV_ID });
    errSpy.mockRestore();
    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toContain("db down");
  });
});
