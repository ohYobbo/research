import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchHotSpotSnapshots } from "./redfox-hotspot";

const jsonResponse = (body: unknown, init?: { ok?: boolean; status?: number }) =>
  ({
    ok: init?.ok ?? true,
    status: init?.status ?? 200,
    json: async () => body,
  }) as unknown as Response;

const NOW = new Date("2026-07-27T04:00:00Z"); // 北京 12:00
const item = (i: number, over: Record<string, unknown> = {}) => ({
  index: i,
  title: `话题${i}`,
  url: `https://example.com/${i}`,
  hotCount: String(1_000_000 - i),
  gmtCreate: "2026-07-27 11:00:28",
  ...over,
});

describe("fetchHotSpotSnapshots", () => {
  beforeEach(() => {
    process.env.REDFOX_API_KEY = "test-key";
  });
  afterEach(() => {
    delete process.env.REDFOX_API_KEY;
    vi.restoreAllMocks();
  });

  it("一次请求拿全平台：platforms/keywords 传空 + 48 小时窗口", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonResponse({ code: 2000, data: {} }));

    await fetchHotSpotSnapshots({ fetchImpl, now: NOW });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      "https://redfox.hk/story/api/hotSpot/getListByPlatformWithKeyword",
    );
    expect(JSON.parse(init.body as string)).toEqual({
      platforms: [],
      keywords: [],
      startDate: "2026-07-26 00:00:00",
      endDate: "2026-07-27 23:59:59",
    });
  });

  it("七个 list 字段各映射成一个平台快照，日期键按 Asia/Shanghai", async () => {
    const lists = ["bdList", "bzList", "dyList", "ksList", "ttList", "wbList", "zhList"];
    const data = Object.fromEntries(lists.map((k) => [k, [item(1), item(2)]]));
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonResponse({ code: 2000, data }));

    const out = await fetchHotSpotSnapshots({ fetchImpl, now: NOW });

    expect(out).toHaveLength(7);
    expect(out.map((s) => s.platform).sort()).toEqual([
      "baidu",
      "bilibili",
      "douyin",
      "kuaishou",
      "toutiao",
      "weibo",
      "zhihu",
    ]);
    expect(out.every((s) => s.capturedDate === "2026-07-27")).toBe(true);
    expect(out[0].source).toBe("hotSpot/getListByPlatformWithKeyword");
    expect(out[0].fetchedAt).toBe(NOW.toISOString());
  });

  it("rank 取上游 index，而不是按热度重排——热度在部分平台并非降序", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        code: 2000,
        data: {
          // 故意让热度乱序：若按热度推名次，rank 就会跟上游榜序不一致
          wbList: [
            item(1, { hotCount: "59116" }),
            item(2, { hotCount: "996237" }),
            item(3, { hotCount: "123" }),
          ],
        },
      }),
    );

    const out = await fetchHotSpotSnapshots({ fetchImpl, now: NOW });

    expect(out[0].items.map((i) => i.rank)).toEqual([1, 2, 3]);
    expect(out[0].items.map((i) => i.hotLabel)).toEqual([
      "59116",
      "996237",
      "123",
    ]);
  });

  it("index 缺失或非法时回落数组序，不至于整条丢弃", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        code: 2000,
        data: {
          zhList: [
            item(1, { index: undefined }),
            item(2, { index: "x" }),
            item(3, { index: 0 }),
          ],
        },
      }),
    );

    const out = await fetchHotSpotSnapshots({ fetchImpl, now: NOW });
    expect(out[0].items.map((i) => i.rank)).toEqual([1, 2, 3]);
  });

  it("热度原文按上游保留，不折算成数字（知乎带中文单位）", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        code: 2000,
        data: { zhList: [item(1, { hotCount: "98 万热度" })] },
      }),
    );

    const out = await fetchHotSpotSnapshots({ fetchImpl, now: NOW });
    expect(out[0].items[0].hotLabel).toBe("98 万热度");
  });

  it("空 list / 非数组 list 不产出快照——空快照会被唯一键焊死在当天", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        code: 2000,
        data: { wbList: [], zhList: null, bdList: [item(1)] },
      }),
    );

    const out = await fetchHotSpotSnapshots({ fetchImpl, now: NOW });
    expect(out.map((s) => s.platform)).toEqual(["baidu"]);
  });

  it("无标题条目丢弃，危险协议链接置空", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        code: 2000,
        data: {
          bdList: [
            item(1, { title: "   " }),
            item(2, { url: "javascript:alert(1)" }),
            null,
          ],
        },
      }),
    );

    const out = await fetchHotSpotSnapshots({ fetchImpl, now: NOW });
    expect(out[0].items).toHaveLength(1);
    expect(out[0].items[0].rank).toBe(2);
    expect(out[0].items[0].url).toBe("");
  });

  it("每平台最多 50 条", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        code: 2000,
        data: { dyList: Array.from({ length: 80 }, (_, i) => item(i + 1)) },
      }),
    );

    const out = await fetchHotSpotSnapshots({ fetchImpl, now: NOW });
    expect(out[0].items).toHaveLength(50);
  });

  it("缺密钥 / 业务错误 / 超时都抛稳定错误且不重试", async () => {
    delete process.env.REDFOX_API_KEY;
    await expect(
      fetchHotSpotSnapshots({ fetchImpl: vi.fn(), now: NOW }),
    ).rejects.toThrow("未配置 REDFOX_API_KEY");
    process.env.REDFOX_API_KEY = "test-key";

    await expect(
      fetchHotSpotSnapshots({
        fetchImpl: vi.fn().mockResolvedValue(jsonResponse({ code: 4001 })),
        now: NOW,
      }),
    ).rejects.toThrow("Redfox API 业务错误");

    const hanging = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_res, rej) => {
          init?.signal?.addEventListener("abort", () =>
            rej(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    await expect(
      fetchHotSpotSnapshots({ fetchImpl: hanging, now: NOW, timeoutMs: 5 }),
    ).rejects.toThrow("Redfox API 请求超时");
    expect(hanging).toHaveBeenCalledTimes(1);
  });
});
