import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const verifySessionCookie = vi.fn();

vi.mock("./admin", () => ({
  SESSION_COOKIE_NAME: "__session",
  getAdminAuth: () => ({ verifySessionCookie }),
}));

import { updateSession } from "./middleware";

function makeReq(path: string, cookie?: string) {
  return new NextRequest(`https://zozo-research.cloud.run${path}`, {
    headers: cookie ? { cookie: `__session=${cookie}` } : {},
  });
}

describe("Firebase middleware updateSession", () => {
  beforeEach(() => {
    verifySessionCookie.mockReset();
  });

  it("未登录访问页面 → 307 重定向至 /login", async () => {
    const res = await updateSession(makeReq("/"));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
  });

  it("未登录访问 /api/* → 401 JSON", async () => {
    const res = await updateSession(makeReq("/api/chat"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "未登录" });
  });

  it("放行公开分享页 /share/* 与 /api/auth/session 与 /api/hot/refresh", async () => {
    expect((await updateSession(makeReq("/share/abc"))).status).toBe(200);
    expect((await updateSession(makeReq("/api/auth/session"))).status).toBe(200);
    expect((await updateSession(makeReq("/api/hot/refresh"))).status).toBe(200);
  });

  it("有效 Session Cookie 放行主页并把 /login 重定向到 /", async () => {
    verifySessionCookie.mockResolvedValue({ uid: "u1" });
    expect((await updateSession(makeReq("/", "valid-cookie"))).status).toBe(200);
    const loginRes = await updateSession(makeReq("/login", "valid-cookie"));
    expect(loginRes.status).toBe(307);
    expect(new URL(loginRes.headers.get("location")!).pathname).toBe("/");
  });

  it("失效 Cookie → 拒绝并清除 __session", async () => {
    verifySessionCookie.mockRejectedValue(new Error("expired"));
    const res = await updateSession(makeReq("/api/documents", "bad-cookie"));
    expect(res.status).toBe(401);
  });
});
