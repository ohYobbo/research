import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  listConversations,
  getConversation,
  upsertConversation,
  renameConversation,
  deleteConversation,
} from "./conversations";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function mockJson(body: unknown, status = 200) {
  fetchMock.mockResolvedValueOnce({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
}

describe("conversations 数据层", () => {
  it("listConversations 调 /api/conversations 并返回分页结果", async () => {
    mockJson({
      items: [{ id: "1", title: "Q", updatedAt: "2026-06-11T00:00:00Z" }],
      hasMore: false,
    });
    const page = await listConversations();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/conversations?limit=30");
    expect(page).toEqual({
      items: [{ id: "1", title: "Q", updatedAt: "2026-06-11T00:00:00Z" }],
      hasMore: false,
    });
  });

  it("listConversations 带 before 与 limit 参数", async () => {
    mockJson({
      items: [
        { id: "a", title: "A", updatedAt: "t3" },
        { id: "b", title: "B", updatedAt: "t2" },
      ],
      hasMore: true,
    });
    const page = await listConversations({ limit: 2, before: "t4" });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/conversations?limit=2&before=t4",
    );
    expect(page.hasMore).toBe(true);
    expect(page.items.map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("listConversations 未登录(401)返回空页", async () => {
    mockJson({ error: "未登录" }, 401);
    expect(await listConversations()).toEqual({ items: [], hasMore: false });
  });

  it("getConversation 返回含 messages 的完整会话", async () => {
    mockJson({
      id: "1",
      title: "Q",
      messages: [{ role: "user", content: "hi" }],
      createdAt: "c",
      updatedAt: "u",
    });
    const conv = await getConversation("1");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/conversations/1");
    expect(conv).toEqual({
      id: "1",
      title: "Q",
      messages: [{ role: "user", content: "hi" }],
      createdAt: "c",
      updatedAt: "u",
    });
  });

  it("getConversation 404 返回 null", async () => {
    mockJson({ error: "会话不存在" }, 404);
    expect(await getConversation("x")).toBeNull();
  });

  it("upsertConversation POST /api/conversations 返回 {id, updatedAt, messages}", async () => {
    mockJson({
      id: "new",
      updatedAt: "t1",
      messages: [{ role: "user", content: "q" }],
    });
    const res = await upsertConversation({
      conversationId: null,
      title: "首问",
      messages: [{ role: "user", content: "q" }],
    });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/conversations");
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("POST");
    expect(res).toEqual({
      id: "new",
      updatedAt: "t1",
      messages: [{ role: "user", content: "q" }],
    });
  });

  it("renameConversation PATCH /api/conversations/:id", async () => {
    mockJson({ ok: true });
    await renameConversation("abc", "新名字");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/conversations/abc");
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("PATCH");
    expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))).toEqual({
      title: "新名字",
    });
  });

  it("出错时抛出服务端 error 文案", async () => {
    mockJson({ error: "boom" }, 500);
    await expect(listConversations()).rejects.toThrow("boom");
  });

  it("deleteConversation 走服务端路由按 id DELETE", async () => {
    mockJson({ ok: true });
    await deleteConversation("z");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/conversations/z");
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("DELETE");
  });
});
