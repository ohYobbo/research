// @vitest-environment node
// 依赖 lib/supabase/admin（浏览器里调用要抛），必须在无 window 的环境下测。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  admin: vi.fn(),
}));
vi.mock("@/lib/hot/snapshots", () => ({ loadHotSnapshots: mocks.load }));
vi.mock("@/lib/supabase/admin", () => ({ getServiceRoleClient: mocks.admin }));

import { POST } from "./route";

const TOKEN = "cron-secret-token";

function post(auth?: string) {
  return new Request("http://localhost/api/hot/refresh", {
    method: "POST",
    ...(auth ? { headers: { authorization: auth } } : {}),
  });
}

describe("POST /api/hot/refresh", () => {
  beforeEach(() => {
    process.env.HOT_REFRESH_TOKEN = TOKEN;
    mocks.admin.mockReset().mockReturnValue({
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    });
    mocks.load.mockReset().mockResolvedValue({
      today: "2026-07-27",
      snapshots: [
        {
          platform: "weibo",
          capturedDate: "2026-07-27",
          items: [{ rank: 1, title: "t" }],
        },
      ],
      outdatedPlatforms: [],
      pendingRefresh: Promise.resolve(),
    });
  });
  afterEach(() => {
    delete process.env.HOT_REFRESH_TOKEN;
  });

  it("未配置 token 时 404，且不暴露「这里有个功能」", async () => {
    delete process.env.HOT_REFRESH_TOKEN;
    const res = await POST(post(`Bearer ${TOKEN}`));
    expect(res.status).toBe(404);
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it("缺 / 错 token 一律 401，不打上游", async () => {
    for (const auth of [
      undefined,
      "Bearer ",
      "Bearer wrong",
      TOKEN, // 少了 Bearer 前缀
      `Bearer ${TOKEN}x`, // 长度不同
    ]) {
      const res = await POST(post(auth));
      expect(res.status).toBe(401);
    }
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it("token 正确但没配 service-role 时 503，如实说明写不了库", async () => {
    mocks.admin.mockReturnValue(null);
    const res = await POST(post(`Bearer ${TOKEN}`));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it("授权通过则抓取并把后台那半段也等完（定时任务没人等）", async () => {
    let backgroundDone = false;
    mocks.load.mockResolvedValue({
      today: "2026-07-27",
      snapshots: [
        {
          platform: "weibo",
          capturedDate: "2026-07-27",
          items: [{ rank: 1, title: "t" }],
        },
      ],
      outdatedPlatforms: ["zhihu"],
      pendingRefresh: Promise.resolve().then(() => {
        backgroundDone = true;
      }),
    });

    const res = await POST(post(`Bearer ${TOKEN}`));

    expect(res.status).toBe(200);
    expect(backgroundDone).toBe(true);
    expect(mocks.load.mock.calls[0][0]).toMatchObject({ allowSyncFetch: true });
    expect(await res.json()).toEqual({
      today: "2026-07-27",
      platforms: [
        { platform: "weibo", capturedDate: "2026-07-27", itemCount: 1 },
      ],
      outdated: ["zhihu"],
    });
  });

  it("读库走 service-role（定时任务没有用户会话，anon 读不到任何行）", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
    mocks.admin.mockReturnValue({ rpc });

    await POST(post(`Bearer ${TOKEN}`));

    const reader = (mocks.load.mock.calls[0][0] as {
      reader: { rpc: (fn: string) => Promise<unknown> };
    }).reader;
    await reader.rpc("hot_snapshots_latest");
    expect(rpc).toHaveBeenCalledWith("hot_snapshots_latest", undefined);
  });
});
