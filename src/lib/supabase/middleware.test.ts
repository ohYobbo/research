import { describe, it, expect, vi, beforeEach } from "vitest";

const { getUserMock, redirectMock, nextMock, jsonMock } = vi.hoisted(() => ({
  getUserMock: vi.fn(),
  redirectMock: vi.fn((url: URL) => ({
    type: "redirect",
    url,
    cookies: { set: vi.fn(), getAll: vi.fn(() => []) },
  })),
  nextMock: vi.fn(() => ({
    type: "next",
    cookies: {
      set: vi.fn(),
      getAll: vi.fn((): Array<{ name: string; value: string }> => []),
    },
  })),
  jsonMock: vi.fn((body: unknown, init?: { status?: number }) => ({
    type: "json",
    body,
    status: init?.status,
  })),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getUser: getUserMock } }),
}));

vi.mock("next/server", () => ({
  NextResponse: { next: nextMock, redirect: redirectMock, json: jsonMock },
}));

import { updateSession } from "./middleware";

function makeRequest(pathname: string) {
  const url = new URL(`https://x.test${pathname}`);
  return {
    nextUrl: Object.assign(url, { clone: () => new URL(url.toString()) }),
    cookies: { getAll: () => [], set: vi.fn() },
  } as unknown as Parameters<typeof updateSession>[0];
}

beforeEach(() => {
  getUserMock.mockReset();
  redirectMock.mockClear();
  nextMock.mockClear();
  jsonMock.mockClear();
});

describe("updateSession 路由守卫", () => {
  it("未登录访问普通页 → 重定向 /login", async () => {
    getUserMock.mockResolvedValue({ data: { user: null } });
    await updateSession(makeRequest("/"));
    expect(redirectMock).toHaveBeenCalled();
    expect((redirectMock.mock.calls[0]![0] as URL).pathname).toBe("/login");
  });

  it("未登录调 /api/* → 401 JSON（fetch 方可辨），不再 307 跳登录页", async () => {
    getUserMock.mockResolvedValue({ data: { user: null } });
    const res = await updateSession(makeRequest("/api/chat"));
    expect(redirectMock).not.toHaveBeenCalled();
    expect((res as unknown as { type: string }).type).toBe("json");
    expect((res as unknown as { status: number }).status).toBe(401);
  });

  it("未登录访问 /share/* → 放行（公开分享）", async () => {
    getUserMock.mockResolvedValue({ data: { user: null } });
    const res = await updateSession(makeRequest("/share/abc"));
    expect(redirectMock).not.toHaveBeenCalled();
    expect((res as unknown as { type: string }).type).toBe("next");
  });

  it("未登录访问 /login → 放行", async () => {
    getUserMock.mockResolvedValue({ data: { user: null } });
    await updateSession(makeRequest("/login"));
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("已登录访问 /login → 重定向首页", async () => {
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    await updateSession(makeRequest("/login"));
    expect(redirectMock).toHaveBeenCalled();
    expect((redirectMock.mock.calls[0]![0] as URL).pathname).toBe("/");
  });

  it("重定向拷贝 supabaseResponse 上刚轮换的会话 cookie（防窄窗口偶发登出）", async () => {
    getUserMock.mockResolvedValue({ data: { user: { id: "u1" } } });
    const fresh = { name: "sb-auth-token", value: "rotated" };
    nextMock.mockReturnValueOnce({
      type: "next",
      cookies: { set: vi.fn(), getAll: vi.fn(() => [fresh]) },
    });
    const res = (await updateSession(makeRequest("/login"))) as unknown as {
      type: string;
      cookies: { set: ReturnType<typeof vi.fn> };
    };
    expect(res.type).toBe("redirect");
    expect(res.cookies.set).toHaveBeenCalledWith(fresh);
  });
});
