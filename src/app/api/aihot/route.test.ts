import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchAiHot: vi.fn(),
  getUser: vi.fn(),
}));
vi.mock("@/lib/aihot/server", () => ({ fetchAiHot: mocks.fetchAiHot }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn().mockResolvedValue({ auth: { getUser: mocks.getUser } }),
}));

import { GET } from "./route";

const RESULT = { view: "hot", entries: [] };

function get(url = "http://localhost/api/aihot") {
  return new Request(url);
}

describe("GET /api/aihot", () => {
  beforeEach(() => {
    mocks.fetchAiHot.mockReset().mockResolvedValue(RESULT);
    mocks.getUser
      .mockReset()
      .mockResolvedValue({ data: { user: { id: "u1" } } });
  });

  it("未登录返回 401，且不打上游（否则站点成了它的公开代理）", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    const res = await GET(get());
    expect(res.status).toBe(401);
    expect(mocks.fetchAiHot).not.toHaveBeenCalled();
  });

  it("不带 view 时默认「热点」视图", async () => {
    const res = await GET(get());
    expect(res.status).toBe(200);
    expect(mocks.fetchAiHot.mock.calls[0][0]).toBe("hot");
    expect(await res.json()).toEqual(RESULT);
  });

  it("时效数据不许浏览器缓存", async () => {
    const res = await GET(get());
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("按登记表接受合法视图", async () => {
    for (const view of ["hot", "latest", "ai-models", "paper", "tip"]) {
      mocks.fetchAiHot.mockClear();
      const res = await GET(get(`http://localhost/api/aihot?view=${view}`));
      expect(res.status).toBe(200);
      expect(mocks.fetchAiHot.mock.calls[0][0]).toBe(view);
    }
  });

  it("未知视图返回 400，不透传给上游", async () => {
    const res = await GET(get("http://localhost/api/aihot?view=../../etc/passwd"));
    expect(res.status).toBe(400);
    expect(mocks.fetchAiHot).not.toHaveBeenCalled();
  });

  it("上游异常兜成 502，不把内部错误信息漏给前端", async () => {
    mocks.fetchAiHot.mockRejectedValue(
      new Error("AI 热点获取失败（503）at https://internal"),
    );
    const res = await GET(get());
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("AI 热点数据源暂时不可用");
    expect(JSON.stringify(body)).not.toContain("internal");
  });

  it("把请求的取消信号透传给上游调用", async () => {
    const req = get();
    await GET(req);
    expect(mocks.fetchAiHot.mock.calls[0][1]).toMatchObject({
      signal: req.signal,
    });
  });
});
