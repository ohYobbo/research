import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { fetchAiHot } from "./server";

const ORIGINAL_BASE = process.env.AIHOT_API_BASE;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** 记录调用 URL 的 fetch 替身 */
function stubFetch(body: unknown, status = 200) {
  return vi.fn(async () => jsonResponse(body, status));
}

const TOPIC = {
  id: "t1",
  title: "Kimi K3 开放日",
  source: { name: "公众号：月之暗面" },
  links: {
    aihot: "https://aihot.virxact.com/items/t1",
    original: "https://mp.weixin.qq.com/s/abc",
  },
  sourceCount: 25,
  signalCount: 0,
  sourceNames: ["X：某人"],
  latestAt: "2026-07-29T02:00:00.000Z",
};

const ITEM = {
  id: "i1",
  title: "在 M1 Max 上运行 Kimi K3",
  originalTitle: null,
  summary: "Deltafin 项目在 64GB M1 Max 上跑起了 2.8T 参数的 MoE 模型。",
  source: { name: "Hacker News 热门" },
  links: {
    aihot: "https://aihot.virxact.com/items/i1",
    original: "https://news.ycombinator.com/item?id=1",
  },
  publishedAt: "2026-07-28T10:00:00.000Z",
  discoveredAt: "2026-07-28T11:00:00.000Z",
  category: "ai-models",
  score: 0.8,
  selected: true,
};

describe("fetchAiHot", () => {
  beforeEach(() => {
    delete process.env.AIHOT_API_BASE;
  });
  afterEach(() => {
    if (ORIGINAL_BASE === undefined) delete process.env.AIHOT_API_BASE;
    else process.env.AIHOT_API_BASE = ORIGINAL_BASE;
    vi.restoreAllMocks();
  });

  it("热点视图打 hot-topics 端点，热度信号是 sourceCount", async () => {
    const fetchImpl = stubFetch({ items: [TOPIC] });
    const result = await fetchAiHot("hot", { fetchImpl });

    expect(fetchImpl.mock.calls[0][0]).toBe(
      "https://aihot.virxact.com/api/v1/hot-topics",
    );
    expect(result.view).toBe("hot");
    expect(result.entries).toEqual([
      {
        id: "t1",
        title: "Kimi K3 开放日",
        url: "https://mp.weixin.qq.com/s/abc",
        source: "公众号：月之暗面",
        sourceCount: 25,
        timestamp: "2026-07-29T02:00:00.000Z",
      },
    ]);
    // 热点榜没有摘要，不该凭空长出来
    expect(result.entries[0]).not.toHaveProperty("summary");
  });

  it("条目视图打 items 端点，带 7d 窗口与条数上限", async () => {
    const fetchImpl = stubFetch({ items: [ITEM] });
    const result = await fetchAiHot("latest", { fetchImpl });

    const url = new URL(fetchImpl.mock.calls[0][0]);
    expect(url.pathname).toBe("/api/v1/items");
    expect(url.searchParams.get("window")).toBe("7d");
    expect(url.searchParams.get("limit")).toBe("50");
    // 「最新」是不限分类的全量流
    expect(url.searchParams.has("category")).toBe(false);

    expect(result.entries[0]).toMatchObject({
      title: "在 M1 Max 上运行 Kimi K3",
      source: "Hacker News 热门",
      // 发布时间优先于收录时间
      timestamp: "2026-07-28T10:00:00.000Z",
    });
    // 条目流没有多信源计数
    expect(result.entries[0]).not.toHaveProperty("sourceCount");
  });

  it("上游的摘要不搬运（卡片版式里没有它的落脚处，留着就是死数据）", async () => {
    const fetchImpl = stubFetch({ items: [ITEM] });
    const result = await fetchAiHot("latest", { fetchImpl });
    expect(result.entries[0]).not.toHaveProperty("summary");
    expect(JSON.stringify(result)).not.toContain("Deltafin");
  });

  it("分类视图把 category 拼进请求", async () => {
    const fetchImpl = stubFetch({ items: [] });
    await fetchAiHot("paper", { fetchImpl });

    expect(new URL(fetchImpl.mock.calls[0][0]).searchParams.get("category")).toBe(
      "paper",
    );
  });

  it("没有 publishedAt 时退回 discoveredAt", async () => {
    const fetchImpl = stubFetch({
      items: [{ ...ITEM, publishedAt: null }],
    });
    const result = await fetchAiHot("latest", { fetchImpl });
    expect(result.entries[0].timestamp).toBe("2026-07-28T11:00:00.000Z");
  });

  it("原文链接缺失时回退站内页", async () => {
    const fetchImpl = stubFetch({
      items: [{ ...TOPIC, links: { aihot: "https://aihot.virxact.com/items/t1" } }],
    });
    const result = await fetchAiHot("hot", { fetchImpl });
    expect(result.entries[0].url).toBe("https://aihot.virxact.com/items/t1");
  });

  it("非 http(s) 链接一律丢弃（上游是外部 UGC，javascript: 会变成 XSS）", async () => {
    const fetchImpl = stubFetch({
      items: [
        {
          ...TOPIC,
          links: { original: "javascript:alert(1)", aihot: "data:text/html,x" },
        },
      ],
    });
    const result = await fetchAiHot("hot", { fetchImpl });
    // 卡片退化为不可点，而不是挂一个能执行脚本的 href
    expect(result.entries[0]).not.toHaveProperty("url");
  });

  it("容忍上游新增的 category 值（文档明确要求），不因没见过就丢条目", async () => {
    const fetchImpl = stubFetch({
      items: [{ ...ITEM, category: "brand-new-category-2027" }],
    });
    const result = await fetchAiHot("latest", { fetchImpl });
    expect(result.entries).toHaveLength(1);
  });

  it("形状不对的条目被跳过，不影响同批其它条目", async () => {
    const fetchImpl = stubFetch({
      items: [null, { ...ITEM, title: "" }, "字符串", ITEM],
    });
    const result = await fetchAiHot("latest", { fetchImpl });
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].id).toBe("i1");
  });

  it("items 不是数组时返回空列表而不是崩", async () => {
    const fetchImpl = stubFetch({ items: null });
    await expect(fetchAiHot("hot", { fetchImpl })).resolves.toEqual({
      view: "hot",
      entries: [],
    });
  });

  it("非 2xx 抛错（不吞成空列表：故障和「今天没热点」是两回事）", async () => {
    const fetchImpl = stubFetch({ error: "boom" }, 503);
    await expect(fetchAiHot("hot", { fetchImpl })).rejects.toThrow(/503/);
  });

  it("超时会中止请求并抛错（用户在等，绝不允许无限期挂住）", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        }),
    );
    await expect(
      fetchAiHot("hot", { fetchImpl, timeoutMs: 20 }),
    ).rejects.toThrow();
  });

  it("调用方取消时立即中止，不等满超时预算", async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        }),
    );
    const promise = fetchAiHot("hot", {
      fetchImpl,
      signal: controller.signal,
      timeoutMs: 60_000,
    });
    controller.abort();
    await expect(promise).rejects.toThrow();
  });

  it("缓存窗口对齐上游 s-maxage：热点 300s、条目流 60s", async () => {
    const fetchImpl = stubFetch({ items: [] });
    await fetchAiHot("hot", { fetchImpl });
    await fetchAiHot("latest", { fetchImpl });

    const nextOf = (i: number) =>
      (fetchImpl.mock.calls[i][1] as { next?: { revalidate: number } }).next;
    expect(nextOf(0)).toEqual({ revalidate: 300 });
    expect(nextOf(1)).toEqual({ revalidate: 60 });
  });

  it("AIHOT_API_BASE 可覆盖上游站点，末尾斜杠不会拼出双斜杠", async () => {
    process.env.AIHOT_API_BASE = "http://localhost:9999/";
    const fetchImpl = stubFetch({ items: [] });
    await fetchAiHot("hot", { fetchImpl });
    expect(fetchImpl.mock.calls[0][0]).toBe(
      "http://localhost:9999/api/v1/hot-topics",
    );
  });
});
