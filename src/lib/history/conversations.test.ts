import { describe, it, expect, vi, beforeEach } from "vitest";

// 可变的"链尾解析结果"与方法调用记录。
// state.result：单结果（多数用例只发一次请求）；state.queue：多请求用例按序出队
//（乐观锁的「条件更新→读→重试」链路一个用例内发多次请求）。
// state.calls 记录各方法最近一次入参；state.log 按序记录全部调用（同名方法多次时用）。
const state: {
  result: { data: unknown; error: unknown };
  queue: Array<{ data: unknown; error: unknown }>;
  calls: Record<string, unknown[]>;
  log: Array<[string, unknown[]]>;
} = { result: { data: null, error: null }, queue: [], calls: {}, log: [] };

function makeBuilder() {
  const builder: Record<string, (...a: unknown[]) => unknown> = {};
  for (const m of [
    "select", "order", "limit", "eq", "lt",
    "insert", "update", "delete", "single", "maybeSingle",
  ]) {
    builder[m] = (...args: unknown[]) => {
      state.calls[m] = args;
      state.log.push([m, args]);
      return builder;
    };
  }
  // PostgrestBuilder 是 thenable：await 任意链尾时按队列出队，队列空则回落单结果
  (builder as unknown as { then: (r: (v: unknown) => void) => void }).then = (
    resolve,
  ) => resolve(state.queue.length > 0 ? state.queue.shift() : state.result);
  return builder;
}

const fromMock = vi.fn(() => makeBuilder());
const getUserMock = vi.fn(async () => ({ data: { user: { id: "u1" } } }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ from: fromMock, auth: { getUser: getUserMock } }),
}));

import {
  listConversations,
  getConversation,
  upsertConversation,
  renameConversation,
  deleteConversation,
} from "./conversations";

beforeEach(() => {
  state.result = { data: null, error: null };
  state.queue = [];
  state.calls = {};
  state.log = [];
  fromMock.mockClear();
});

describe("conversations 数据层", () => {
  it("listConversations 取轻量字段、倒序，映射为 camelCase（分页返回）", async () => {
    state.result = {
      data: [{ id: "1", title: "Q", updated_at: "2026-06-11T00:00:00Z" }],
      error: null,
    };
    const page = await listConversations();
    expect(fromMock).toHaveBeenCalledWith("conversations");
    expect(state.calls.select).toEqual(["id, title, updated_at"]);
    // 显式按 owner 过滤作纵深防御（RLS owner-only 之上）
    expect(state.calls.eq).toEqual(["user_id", "u1"]);
    expect(state.calls.order).toEqual(["updated_at", { ascending: false }]);
    // 多取 1 条判断 hasMore（默认页大小 30）
    expect(state.calls.limit).toEqual([31]);
    // 无 before 游标：首页不加 lt 过滤
    expect(state.calls.lt).toBeUndefined();
    expect(page).toEqual({
      items: [{ id: "1", title: "Q", updatedAt: "2026-06-11T00:00:00Z" }],
      hasMore: false,
    });
  });

  it("listConversations 带 before 游标 → lt 过滤；满 limit+1 行时 hasMore=true 且截断", async () => {
    state.result = {
      data: [
        { id: "a", title: "A", updated_at: "t3" },
        { id: "b", title: "B", updated_at: "t2" },
        { id: "c", title: "C", updated_at: "t1" },
      ],
      error: null,
    };
    const page = await listConversations({ limit: 2, before: "t4" });
    expect(state.calls.lt).toEqual(["updated_at", "t4"]);
    expect(state.calls.limit).toEqual([3]);
    expect(page.hasMore).toBe(true);
    expect(page.items.map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("getConversation 返回含 messages 的完整会话", async () => {
    state.result = {
      data: {
        id: "1", title: "Q",
        messages: [{ role: "user", content: "hi" }],
        created_at: "c", updated_at: "u",
      },
      error: null,
    };
    const conv = await getConversation("1");
    expect(state.calls.eq).toEqual(["id", "1"]);
    expect(conv).toEqual({
      id: "1", title: "Q",
      messages: [{ role: "user", content: "hi" }],
      createdAt: "c", updatedAt: "u",
    });
  });

  it("getConversation 无数据返回 null", async () => {
    state.result = { data: null, error: null };
    expect(await getConversation("x")).toBeNull();
  });

  it("upsertConversation 无 id 走 insert，返回 {id, updatedAt, messages}", async () => {
    state.result = { data: { id: "new" }, error: null };
    const res = await upsertConversation({
      conversationId: null,
      title: "首问",
      messages: [{ role: "user", content: "q" }],
    });
    const insertArg = state.calls.insert![0] as Record<string, unknown>;
    expect(insertArg.title).toBe("首问");
    expect(insertArg.messages).toEqual([{ role: "user", content: "q" }]);
    expect(typeof insertArg.updated_at).toBe("string");
    expect(res.id).toBe("new");
    expect(res.updatedAt).toBe(insertArg.updated_at);
    expect(res.messages).toEqual([{ role: "user", content: "q" }]);
  });

  it("upsertConversation isNew + 预生成 id 走 insert 并写入该 id（附件预建会话）", async () => {
    state.result = { data: { id: "draft-1" }, error: null };
    const res = await upsertConversation({
      conversationId: "draft-1",
      isNew: true,
      title: "首问",
      messages: [{ role: "user", content: "q" }],
    });
    const insertArg = state.calls.insert![0] as Record<string, unknown>;
    expect(insertArg.id).toBe("draft-1");
    expect(insertArg.title).toBe("首问");
    expect(state.calls.update).toBeUndefined();
    expect(res.id).toBe("draft-1");
  });

  const TURN: Array<{ role: "user" | "assistant"; content: string }> = [
    { role: "user", content: "q2" },
    { role: "assistant", content: "a2" },
  ];
  const BASE: Array<{ role: "user" | "assistant"; content: string }> = [
    { role: "user", content: "q1" },
    { role: "assistant", content: "a1" },
  ];

  it("upsertConversation 带基线命中：一次条件更新（id + updated_at 双条件）完成", async () => {
    state.queue = [{ data: [{ id: "abc" }], error: null }];
    const msgs = [...BASE, ...TURN];
    const res = await upsertConversation({
      conversationId: "abc",
      title: "x",
      messages: msgs,
      baseUpdatedAt: "t1",
    });
    const eqCalls = state.log.filter(([m]) => m === "eq").map(([, a]) => a);
    expect(eqCalls).toEqual([
      ["id", "abc"],
      ["updated_at", "t1"],
    ]);
    expect(res.id).toBe("abc");
    expect(res.messages).toEqual(msgs);
    // 命中即返回：不发读请求
    expect(state.log.filter(([m]) => m === "maybeSingle")).toHaveLength(0);
  });

  it("upsertConversation 无基线：先读基线再条件更新", async () => {
    state.queue = [
      // 读：库里就是我们的基线视图（长度 = 入参 - 本轮两条）
      { data: { messages: BASE, updated_at: "t1" }, error: null },
      // 条件更新命中
      { data: [{ id: "abc" }], error: null },
    ];
    const msgs = [...BASE, ...TURN];
    const res = await upsertConversation({
      conversationId: "abc",
      title: "x",
      messages: msgs,
    });
    // 库未被并发改动：直写完整入参
    expect(res.messages).toEqual(msgs);
    const updateArgs = state.log.filter(([m]) => m === "update");
    expect(updateArgs).toHaveLength(1);
  });

  it("upsertConversation 基线冲突：读最新并把本轮追加到并发端轮次之后重试", async () => {
    const otherTurn = [
      { role: "user", content: "q2'" },
      { role: "assistant", content: "a2'" },
    ];
    state.queue = [
      { data: [], error: null }, // 条件更新未命中（另一端已写）
      { data: { messages: [...BASE, ...otherTurn], updated_at: "t2" }, error: null },
      { data: [{ id: "abc" }], error: null }, // 重试命中
    ];
    const res = await upsertConversation({
      conversationId: "abc",
      title: "x",
      messages: [...BASE, ...TURN],
      baseUpdatedAt: "t1",
    });
    // 双端轮次都保住：并发端在前、本轮在后
    expect(res.messages).toEqual([...BASE, ...otherTurn, ...TURN]);
    // 重试的条件基线换成读到的 t2
    const eqCalls = state.log.filter(([m]) => m === "eq").map(([, a]) => a);
    expect(eqCalls[eqCalls.length - 1]).toEqual(["updated_at", "t2"]);
  });

  it("upsertConversation 重试防重：库尾两条与本轮相同（上次写实际已成功）不重复追加", async () => {
    state.queue = [
      { data: [], error: null },
      { data: { messages: [...BASE, ...TURN], updated_at: "t2" }, error: null },
      { data: [{ id: "abc" }], error: null },
    ];
    const res = await upsertConversation({
      conversationId: "abc",
      title: "x",
      messages: [...BASE, ...TURN],
      baseUpdatedAt: "t1",
    });
    expect(res.messages).toEqual([...BASE, ...TURN]); // 不出现两份 TURN
  });

  it("upsertConversation 会话已被删除：读不到行报错", async () => {
    state.queue = [
      { data: [], error: null }, // 条件更新未命中
      { data: null, error: null }, // 行已不存在
    ];
    await expect(
      upsertConversation({
        conversationId: "abc",
        title: "x",
        messages: [...BASE, ...TURN],
        baseUpdatedAt: "t1",
      }),
    ).rejects.toThrow("已被删除");
  });

  it("renameConversation 只更新 title、按 id 定位", async () => {
    state.result = { data: null, error: null };
    await renameConversation("abc", "新名字");
    const updateArg = state.calls.update![0] as Record<string, unknown>;
    expect(updateArg).toEqual({ title: "新名字" });
    expect(state.calls.eq).toEqual(["id", "abc"]);
  });

  it("出错时抛出 error.message", async () => {
    state.result = { data: null, error: { message: "boom" } };
    await expect(listConversations()).rejects.toThrow("boom");
  });

  it("deleteConversation 走服务端路由（连带删附件），按 id DELETE", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
    vi.stubGlobal("fetch", fetchMock);
    await deleteConversation("z");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/conversations/z");
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("DELETE");
    // 不再直连 supabase 删会话行
    expect(state.calls.delete).toBeUndefined();
    vi.unstubAllGlobals();
  });
});
