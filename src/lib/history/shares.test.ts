import { describe, it, expect, vi, beforeEach } from "vitest";

const state: {
  result: { data: unknown; error: unknown };
  calls: Record<string, unknown[]>;
} = { result: { data: null, error: null }, calls: {} };

function makeBuilder() {
  const builder: Record<string, (...a: unknown[]) => unknown> = {};
  for (const m of ["insert", "select", "single", "eq", "order", "delete"]) {
    builder[m] = (...args: unknown[]) => {
      state.calls[m] = args;
      return builder;
    };
  }
  (builder as unknown as { then: (r: (v: unknown) => void) => void }).then = (
    resolve,
  ) => resolve(state.result);
  return builder;
}
const fromMock = vi.fn(() => makeBuilder());
const getUserMock = vi.fn(async () => ({ data: { user: { id: "u1" } } }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ from: fromMock, auth: { getUser: getUserMock } }),
}));

import { createSharedTurn, listSharedTurns, deleteSharedTurn } from "./shares";

beforeEach(() => {
  state.result = { data: null, error: null };
  state.calls = {};
  fromMock.mockClear();
  getUserMock.mockClear();
});

describe("shares 数据层", () => {
  it("createSharedTurn 插入 title+messages 并返回新 id", async () => {
    state.result = { data: { id: "s1" }, error: null };
    const id = await createSharedTurn({
      title: "Q",
      messages: [
        { role: "user", content: "q" },
        { role: "assistant", content: "a" },
      ],
    });
    expect(fromMock).toHaveBeenCalledWith("shared_turns");
    const insertArg = state.calls.insert![0] as Record<string, unknown>;
    expect(insertArg.title).toBe("Q");
    expect((insertArg.messages as unknown[]).length).toBe(2);
    expect(state.calls.select).toEqual(["id"]);
    expect(id).toBe("s1");
  });

  it("出错时抛出 error.message", async () => {
    state.result = { data: null, error: { message: "boom" } };
    await expect(
      createSharedTurn({ title: "Q", messages: [] }),
    ).rejects.toThrow("boom");
  });

  it("listSharedTurns 显式按 user_id 过滤（公读表，过滤是正确性要求）、倒序、映射 camelCase", async () => {
    state.result = {
      data: [{ id: "s1", title: "Q", created_at: "2026-07-01T00:00:00Z" }],
      error: null,
    };
    const list = await listSharedTurns();
    expect(fromMock).toHaveBeenCalledWith("shared_turns");
    expect(state.calls.select).toEqual(["id, title, created_at"]);
    expect(state.calls.eq).toEqual(["user_id", "u1"]);
    expect(state.calls.order).toEqual(["created_at", { ascending: false }]);
    expect(list).toEqual([
      { id: "s1", title: "Q", createdAt: "2026-07-01T00:00:00Z" },
    ]);
  });

  it("listSharedTurns 未登录返回空数组，不发查询", async () => {
    getUserMock.mockResolvedValueOnce({ data: { user: null } } as never);
    expect(await listSharedTurns()).toEqual([]);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("deleteSharedTurn 按 id 删除快照行", async () => {
    state.result = { data: null, error: null };
    await deleteSharedTurn("s9");
    expect(fromMock).toHaveBeenCalledWith("shared_turns");
    expect(state.calls.delete).toEqual([]);
    expect(state.calls.eq).toEqual(["id", "s9"]);
  });

  it("deleteSharedTurn 出错时抛出 error.message", async () => {
    state.result = { data: null, error: { message: "denied" } };
    await expect(deleteSharedTurn("s9")).rejects.toThrow("denied");
  });
});
