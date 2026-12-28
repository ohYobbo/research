import { describe, it, expect, vi, beforeEach } from "vitest";

const sstate: {
  user: { id: string } | null;
  row: { data: unknown; error: unknown };
} = { user: null, row: { data: null, error: null } };

function makeBuilder() {
  const b: Record<string, (...a: unknown[]) => unknown> = {};
  for (const m of ["select", "eq", "maybeSingle"]) {
    b[m] = () => b;
  }
  (b as unknown as { then: (r: (v: unknown) => void) => void }).then = (
    resolve,
  ) => resolve(sstate.row);
  return b;
}
const fromMock = vi.fn(() => makeBuilder());
const getUserMock = vi.fn(async () => ({ data: { user: sstate.user } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: { getUser: getUserMock },
    from: fromMock,
  })),
}));

import { getConversationForViewer } from "./conversations.server";

beforeEach(() => {
  sstate.user = null;
  sstate.row = { data: null, error: null };
  fromMock.mockClear();
});

describe("getConversationForViewer", () => {
  it("查不到（RLS 拦截/不存在）返回 null", async () => {
    sstate.row = { data: null, error: null };
    expect(await getConversationForViewer("x")).toBeNull();
  });

  it("查询报错（DB 瞬时故障）→ 抛错，与「查不到→null」区分（不再误跳登录页）", async () => {
    sstate.row = { data: null, error: { message: "db down" } };
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(getConversationForViewer("c1")).rejects.toThrow(
      /载入会话失败/,
    );
    errSpy.mockRestore();
  });

  it("owner：isOwner=true", async () => {
    sstate.user = { id: "u1" };
    sstate.row = {
      data: {
        id: "c1", title: "Q", messages: [], created_at: "c",
        updated_at: "u", user_id: "u1",
      },
      error: null,
    };
    const v = await getConversationForViewer("c1");
    expect(v?.isOwner).toBe(true);
    expect(v?.conversation.id).toBe("c1");
  });

  it("会话 owner-only：读到即自己的，带完整 messages", async () => {
    sstate.user = { id: "u1" };
    sstate.row = {
      data: {
        id: "c1", title: "Q",
        messages: [{ role: "user", content: "hi" }],
        created_at: "c", updated_at: "u", user_id: "u1",
      },
      error: null,
    };
    const v = await getConversationForViewer("c1");
    expect(v?.isOwner).toBe(true);
    expect(v?.conversation.messages).toHaveLength(1);
  });
});
