import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createSharedTurn, listSharedTurns, deleteSharedTurn } from "./shares";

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

describe("shares 数据层", () => {
  it("createSharedTurn POST /api/shares 并返回新 id", async () => {
    mockJson({ id: "s1" });
    const id = await createSharedTurn({
      title: "Q",
      messages: [
        { role: "user", content: "q" },
        { role: "assistant", content: "a" },
      ],
    });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/shares");
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("POST");
    expect(id).toBe("s1");
  });

  it("出错时抛出 error 文案", async () => {
    mockJson({ error: "boom" }, 500);
    await expect(
      createSharedTurn({ title: "Q", messages: [] }),
    ).rejects.toThrow("boom");
  });

  it("listSharedTurns GET /api/shares", async () => {
    mockJson({
      items: [{ id: "s1", title: "Q", createdAt: "2026-07-01T00:00:00Z" }],
    });
    const list = await listSharedTurns();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/shares");
    expect(list).toEqual([
      { id: "s1", title: "Q", createdAt: "2026-07-01T00:00:00Z" },
    ]);
  });

  it("listSharedTurns 未登录(401)返回空数组", async () => {
    mockJson({ error: "未登录" }, 401);
    expect(await listSharedTurns()).toEqual([]);
  });

  it("deleteSharedTurn DELETE /api/shares/:id", async () => {
    mockJson({ ok: true });
    await deleteSharedTurn("s9");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/shares/s9");
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("DELETE");
  });

  it("deleteSharedTurn 出错时抛出 error 文案", async () => {
    mockJson({ error: "denied" }, 403);
    await expect(deleteSharedTurn("s9")).rejects.toThrow("denied");
  });
});
