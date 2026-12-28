import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  getUser: vi.fn(),
  rpc: vi.fn(),
  after: vi.fn(),
}));
vi.mock("@/lib/hot/query", () => ({ queryHotTopics: mocks.query }));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn().mockResolvedValue({
    auth: { getUser: mocks.getUser },
    rpc: mocks.rpc,
  }),
}));

import { GET } from "./route";

const RESULT = {
  today: "2026-07-27",
  coverage: "各榜数据日期：微博 2026-07-27。",
  boards: [],
  crossPlatformTopics: [],
};

function get(url = "http://localhost/api/hot") {
  return new Request(url);
}

describe("GET /api/hot", () => {
  beforeEach(() => {
    mocks.query.mockReset().mockResolvedValue(RESULT);
    mocks.rpc.mockReset().mockResolvedValue({ data: [], error: null });
    mocks.after.mockReset();
    mocks.getUser
      .mockReset()
      .mockResolvedValue({ data: { user: { id: "u1" } } });
  });

  it("未登录返回 401，不查库", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    const res = await GET(get());
    expect(res.status).toBe(401);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("返回热榜结果且不许浏览器缓存（时效数据）", async () => {
    const res = await GET(get());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual(RESULT);
  });

  it("读路径走 anon+RLS 的 rpc 适配器，不用 service-role", async () => {
    await GET(get());
    const opts = mocks.query.mock.calls[0][1] as {
      reader: { rpc: (fn: string) => Promise<unknown> };
      allowSyncFetch?: boolean;
    };
    await opts.reader.rpc("hot_snapshots_latest");
    expect(mocks.rpc).toHaveBeenCalledWith("hot_snapshots_latest", undefined);
    expect(opts.allowSyncFetch).toBe(true);
  });

  it("platform 参数按白名单过滤，未知值被忽略", async () => {
    await GET(
      get("http://localhost/api/hot?platform=weibo&platform=twitter&platform=zhihu"),
    );
    expect(mocks.query.mock.calls[0][0]).toMatchObject({
      platforms: ["weibo", "zhihu"],
    });
  });

  it("没有合法 platform 时不带该字段（= 全部平台）", async () => {
    await GET(get("http://localhost/api/hot?platform=twitter"));
    expect(mocks.query.mock.calls[0][0]).not.toHaveProperty("platforms");
  });

  it("topN 夹到 [1,50]，非法值回落默认 20", async () => {
    const topNOf = async (qs: string) => {
      mocks.query.mockClear();
      await GET(get(`http://localhost/api/hot${qs}`));
      return (mocks.query.mock.calls[0][0] as { topN: number }).topN;
    };
    expect(await topNOf("")).toBe(20);
    expect(await topNOf("?topN=5")).toBe(5);
    expect(await topNOf("?topN=999")).toBe(50);
    expect(await topNOf("?topN=0")).toBe(20);
    expect(await topNOf("?topN=abc")).toBe(20);
  });

  it("后台补抓交给 after()，不留浮空 promise", async () => {
    await GET(get());
    const opts = mocks.query.mock.calls[0][1] as {
      scheduleBackground: (t: Promise<void>) => void;
    };
    const task = Promise.resolve();
    opts.scheduleBackground(task);
    expect(mocks.after).toHaveBeenCalledWith(task);
  });

  it("拿不到请求作用域时（after 抛错）不把异常冒泡出去", async () => {
    mocks.after.mockImplementation(() => {
      throw new Error("after() outside request scope");
    });
    await GET(get());
    const opts = mocks.query.mock.calls[0][1] as {
      scheduleBackground: (t: Promise<void>) => void;
    };
    expect(() => opts.scheduleBackground(Promise.resolve())).not.toThrow();
  });
});
