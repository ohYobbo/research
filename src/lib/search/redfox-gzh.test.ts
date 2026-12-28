import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createCharBudget } from "./budget";
import { GZH_COVERAGE_NOTE, searchGzhHotArticles } from "./redfox-gzh";

const jsonResponse = (body: unknown, init?: { ok?: boolean; status?: number }) =>
  ({
    ok: init?.ok ?? true,
    status: init?.status ?? 200,
    json: async () => body,
  }) as unknown as Response;

const NOW = new Date("2026-07-27T12:00:00Z");

describe("searchGzhHotArticles", () => {
  beforeEach(() => {
    process.env.REDFOX_API_KEY = "test-key";
  });
  afterEach(() => {
    delete process.env.REDFOX_API_KEY;
    vi.restoreAllMocks();
  });

  it("用服务端密钥请求 hotArticle 端点并带受控日期区间", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonResponse({ code: 2000, data: { articles: [] } }));

    await searchGzhHotArticles({ keyword: "AI写作" }, { fetchImpl, now: NOW });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://redfox.hk/story/api/gzh/search/hotArticle");
    expect((init.headers as Record<string, string>)["X-API-KEY"]).toBe("test-key");
    expect(JSON.parse(init.body as string)).toMatchObject({
      keyword: "AI写作",
      pageNum: 1,
      pageSize: 50,
      startDate: "2026-07-20",
      endDate: "2026-07-27",
    });
  });

  it("规范化字段、互动数字与安全链接", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        code: 2000,
        data: {
          keyword: "AI写作",
          total: "1.2w",
          articles: [
            {
              id: "1694202751",
              title: "  苹果国行 AI 刷屏之外  ",
              summary: "把智能装进手机的秘诀",
              author: "APPSO",
              publicTime: "2026-07-20 19:28:00",
              url: "https://mp.weixin.qq.com/s?__biz=abc&mid=1",
              clicksCount: 100001,
              likeCount: "944",
              shareCount: "2,189",
              commentsCount: 12,
              watchCount: "1.5w",
              totalScore: 8.8,
            },
          ],
        },
      }),
    );

    const out = await searchGzhHotArticles(
      { keyword: "AI写作" },
      { fetchImpl, now: NOW },
    );

    expect(out.total).toBe(12_000);
    expect(out.coverage).toBe(GZH_COVERAGE_NOTE);
    expect(out.items[0]).toMatchObject({
      articleId: "1694202751",
      title: "苹果国行 AI 刷屏之外",
      author: "APPSO",
      articleLink: "https://mp.weixin.qq.com/s?__biz=abc&mid=1",
      clicksCount: 100_001,
      likeCount: 944,
      shareCount: 2189,
      watchCount: 15_000,
    });
  });

  it("author 缺失时回落 sourceUsernickname，危险协议链接被丢弃", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        code: 2000,
        data: {
          articles: [
            {
              id: "a1",
              title: "标题",
              author: null,
              sourceUsernickname: "备用作者",
              url: "javascript:alert(1)",
            },
          ],
        },
      }),
    );

    const out = await searchGzhHotArticles(
      { keyword: "k" },
      { fetchImpl, now: NOW },
    );

    expect(out.items[0].author).toBe("备用作者");
    expect(out.items[0].articleLink).toBe("");
  });

  it("丢弃 publicTagInfo 与 imageUrl（大块嵌套 JSON，白吃预算且是额外注入面）", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        code: 2000,
        data: {
          articles: [
            {
              id: "a1",
              title: "标题",
              publicTagInfo: JSON.stringify({ tags: [{ tag_link: "https://evil" }] }),
              imageUrl: "https://mmbiz.qpic.cn/x.jpg",
            },
          ],
        },
      }),
    );

    const out = await searchGzhHotArticles(
      { keyword: "k" },
      { fetchImpl, now: NOW },
    );

    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain("publicTagInfo");
    expect(serialized).not.toContain("tag_link");
    expect(serialized).not.toContain("imageUrl");
  });

  it("与其他工具共享同一预算池：额度用完后拿不到条目", async () => {
    const articles = Array.from({ length: 50 }, (_, i) => ({
      id: `a-${i}`,
      title: `标题${i}`,
      summary: "摘".repeat(150),
    }));
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonResponse({ code: 2000, data: { articles } }));

    const budget = createCharBudget(2_000);
    const first = await searchGzhHotArticles(
      { keyword: "k" },
      { fetchImpl, now: NOW, budget },
    );
    expect(first.items.length).toBeGreaterThan(0);
    expect(first.items.length).toBeLessThan(50);

    // 池子已被第一次调用吃掉大部分，第二次只能拿到更少甚至为 0
    const second = await searchGzhHotArticles(
      { keyword: "k2" },
      { fetchImpl, now: NOW, budget },
    );
    expect(second.items.length).toBeLessThan(first.items.length);
    expect(budget.remaining()).toBeLessThan(2_000);
  });

  it("summary 超长时截断，不把整包撑大", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        code: 2000,
        data: {
          articles: [{ id: "a1", title: "t", summary: "长".repeat(5_000) }],
        },
      }),
    );

    const out = await searchGzhHotArticles(
      { keyword: "k" },
      { fetchImpl, now: NOW },
    );

    expect(out.items[0].summary.length).toBeLessThanOrEqual(200);
  });

  it("拒绝空关键词与越界日期", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonResponse({ code: 2000, data: { articles: [] } }));
    const opts = { fetchImpl, now: NOW };

    await expect(searchGzhHotArticles({ keyword: "  " }, opts)).rejects.toThrow(
      "keyword 必须是 1–100 个字符",
    );
    await expect(
      searchGzhHotArticles({ keyword: "k", endDate: "2026-08-01" }, opts),
    ).rejects.toThrow("endDate 不得晚于当前日期");
    await expect(
      searchGzhHotArticles({ keyword: "k", startDate: "2026-01-01" }, opts),
    ).rejects.toThrow("startDate 只能查询最近 30 天");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("缺密钥、HTTP 错误、业务错误、响应格式错误均抛稳定错误", async () => {
    const ok = vi
      .fn()
      .mockResolvedValue(jsonResponse({ code: 2000, data: { articles: [] } }));

    delete process.env.REDFOX_API_KEY;
    await expect(
      searchGzhHotArticles({ keyword: "k" }, { fetchImpl: ok, now: NOW }),
    ).rejects.toThrow("未配置 REDFOX_API_KEY");
    process.env.REDFOX_API_KEY = "test-key";

    await expect(
      searchGzhHotArticles(
        { keyword: "k" },
        {
          fetchImpl: vi
            .fn()
            .mockResolvedValue(jsonResponse({}, { ok: false, status: 503 })),
          now: NOW,
        },
      ),
    ).rejects.toThrow("Redfox API HTTP 错误：503");

    await expect(
      searchGzhHotArticles(
        { keyword: "k" },
        {
          fetchImpl: vi.fn().mockResolvedValue(jsonResponse({ code: 4001 })),
          now: NOW,
        },
      ),
    ).rejects.toThrow("Redfox API 业务错误");

    await expect(
      searchGzhHotArticles(
        { keyword: "k" },
        {
          fetchImpl: vi
            .fn()
            .mockResolvedValue(jsonResponse({ code: 2000, data: {} })),
          now: NOW,
        },
      ),
    ).rejects.toThrow("Redfox API 响应格式错误");
  });

  it("到达超时预算后中止请求且不重试", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );

    await expect(
      searchGzhHotArticles(
        { keyword: "k" },
        { fetchImpl, now: NOW, timeoutMs: 5 },
      ),
    ).rejects.toThrow("Redfox API 请求超时");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
