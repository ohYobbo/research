import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { tavilySearch } from "./tavily";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("tavilySearch", () => {
  beforeEach(() => {
    vi.stubEnv("TAVILY_API_KEY", "test-key");
    vi.stubEnv("TAVILY_SEARCH_DEPTH", "");
    vi.stubEnv("TAVILY_MAX_RESULTS", "");
    vi.stubEnv("TAVILY_BASE_URL", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("构造正确的 Tavily 请求（/search、Bearer、默认参数）", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ results: [] }));
    await tavilySearch("最新 deepseek 版本", { fetchImpl });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.tavily.com/search");
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe("Bearer test-key");
    const body = JSON.parse(init.body);
    expect(body.query).toBe("最新 deepseek 版本");
    expect(body.search_depth).toBe("basic");
    expect(body.include_answer).toBe(true);
    expect(body.max_results).toBe(5);
  });

  it("返回结构化 answer 与 sources", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        answer: "DeepSeek 最新是 V4。",
        results: [
          { title: "标题A", url: "https://a.com", content: "正文A" },
          { title: "标题B", url: "https://b.com", content: "正文B" },
        ],
      }),
    );
    const out = await tavilySearch("q", { fetchImpl });
    expect(out.answer).toBe("DeepSeek 最新是 V4。");
    expect(out.sources).toEqual([
      { title: "标题A", url: "https://a.com", content: "正文A" },
      { title: "标题B", url: "https://b.com", content: "正文B" },
    ]);
  });

  it("结果含 published_date 时映射为 publishedDate", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        results: [
          {
            title: "新闻",
            url: "https://n.com",
            content: "正文",
            published_date: "2026-06-01",
          },
        ],
      }),
    );
    const out = await tavilySearch("q", { fetchImpl });
    expect(out.sources[0].publishedDate).toBe("2026-06-01");
  });

  it("过滤无 url 的结果（无法引用）", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        results: [
          { title: "有效", url: "https://a.com", content: "x" },
          { title: "无链接", content: "y" },
        ],
      }),
    );
    const out = await tavilySearch("q", { fetchImpl });
    expect(out.sources).toHaveLength(1);
    expect(out.sources[0].url).toBe("https://a.com");
  });

  it("缺标题回落「(无标题)」", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({ results: [{ url: "https://a.com", content: "x" }] }),
    );
    const out = await tavilySearch("q", { fetchImpl });
    expect(out.sources[0].title).toBe("(无标题)");
  });

  it("空结果返回空 sources", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ results: [] }));
    const out = await tavilySearch("q", { fetchImpl });
    expect(out.sources).toEqual([]);
    expect(out.answer).toBeUndefined();
  });

  it("未配置 key → 抛错", async () => {
    vi.stubEnv("TAVILY_API_KEY", "");
    await expect(tavilySearch("q", { fetchImpl: vi.fn() })).rejects.toThrow(
      /TAVILY_API_KEY/,
    );
  });

  it("非 200 → 抛错含状态码", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response("rate limited", { status: 429 }));
    await expect(tavilySearch("q", { fetchImpl })).rejects.toThrow(/429/);
  });

  it("env 覆盖 search_depth 与 max_results", async () => {
    vi.stubEnv("TAVILY_SEARCH_DEPTH", "advanced");
    vi.stubEnv("TAVILY_MAX_RESULTS", "3");
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ results: [] }));
    await tavilySearch("q", { fetchImpl });
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body.search_depth).toBe("advanced");
    expect(body.max_results).toBe(3);
  });
});
