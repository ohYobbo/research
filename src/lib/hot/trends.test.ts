import { describe, expect, it } from "vitest";

import {
  buildCrossPlatformTopics,
  normalizeTitle,
  readTitleHistory,
  type TitleHistoryRow,
} from "./trends";
import type { HotItem, HotPlatform, HotSnapshot } from "./types";

const snap = (
  platform: HotPlatform,
  titles: Array<string | [string, number]>,
  capturedDate = "2026-07-27",
): HotSnapshot => ({
  platform,
  capturedDate,
  source: "test",
  items: titles.map((t, i): HotItem => {
    const [title, rank] = Array.isArray(t) ? t : [t, i + 1];
    return {
      rank,
      title,
      url: `https://example.com/${encodeURIComponent(title)}`,
      hotLabel: "1000",
      publishedAt: "2026-07-27 10:00:00",
    };
  }),
  fetchedAt: "2026-07-27T04:00:00.000Z",
});

const history = (
  platform: HotPlatform,
  capturedDate: string,
  titles: string[],
): TitleHistoryRow => ({
  platform,
  capturedDate,
  titles: new Set(titles.map(normalizeTitle)),
});

describe("normalizeTitle", () => {
  it("抹掉空白与包裹符号，让跨平台的同一话题能对上", () => {
    expect(normalizeTitle("#长鑫科技市值超过英特尔#")).toBe(
      normalizeTitle("长鑫科技市值超过英特尔"),
    );
    expect(normalizeTitle("【重庆山体崩塌】救援进展")).toBe(
      normalizeTitle("重庆山体崩塌救援进展"),
    );
    expect(normalizeTitle("“三个有利于”指引申报")).toBe(
      normalizeTitle("三个有利于指引申报"),
    );
    expect(normalizeTitle("AI Coding")).toBe(normalizeTitle("ai　coding"));
  });

  it("全是符号的标题归一化为空串（调用方据此丢弃）", () => {
    expect(normalizeTitle("###")).toBe("");
    expect(normalizeTitle("   ")).toBe("");
  });
});

describe("buildCrossPlatformTopics", () => {
  it("只留跨平台同现的话题，按平台数降序、最好名次升序", () => {
    const out = buildCrossPlatformTopics({
      snapshots: [
        snap("weibo", ["三平台话题", "两平台话题", "微博独有"]),
        snap("zhihu", [["两平台话题", 1], ["三平台话题", 2]]),
        snap("douyin", [["三平台话题", 5]]),
      ],
    });

    expect(out.map((t) => [t.title, t.platformCount, t.bestRank])).toEqual([
      ["三平台话题", 3, 1],
      ["两平台话题", 2, 1],
    ]);
    expect(out.map((t) => t.title)).not.toContain("微博独有");
  });

  it("同一话题在各平台的名次都记下来，并按名次好→差排列", () => {
    const out = buildCrossPlatformTopics({
      snapshots: [
        snap("weibo", [["同一件事", 7]]),
        snap("zhihu", [["同一件事", 2]]),
        snap("baidu", [["同一件事", 15]]),
      ],
    });

    expect(out[0].platforms).toEqual([
      { platform: "zhihu", label: "知乎", rank: 2 },
      { platform: "weibo", label: "微博", rank: 7 },
      { platform: "baidu", label: "百度", rank: 15 },
    ]);
    // 展示标题与链接取名次最好那条
    expect(out[0].bestRank).toBe(2);
    expect(out[0].url).toContain(encodeURIComponent("同一件事"));
  });

  it("写法有差异的同一话题能合并（#话题# 与裸标题）", () => {
    const out = buildCrossPlatformTopics({
      snapshots: [
        snap("weibo", ["#长鑫科技市值超过英特尔#"]),
        snap("zhihu", ["长鑫科技市值超过英特尔"]),
      ],
    });
    expect(out).toHaveLength(1);
    expect(out[0].platformCount).toBe(2);
  });

  it("榜尾条目按 topN 截掉（名次越靠后，跨平台同现越没意义）", () => {
    const out = buildCrossPlatformTopics({
      snapshots: [
        snap("weibo", [["尾部话题", 45]]),
        snap("zhihu", [["尾部话题", 48]]),
      ],
      topN: 30,
    });
    expect(out).toEqual([]);
  });

  it("minPlatforms=1 时单平台话题也返回", () => {
    const out = buildCrossPlatformTopics({
      snapshots: [snap("weibo", ["微博独有"])],
      minPlatforms: 1,
    });
    expect(out.map((t) => t.title)).toEqual(["微博独有"]);
  });

  it("没有历史时连续在榜天数一律为 1，不瞎猜", () => {
    const out = buildCrossPlatformTopics({
      snapshots: [snap("weibo", ["话题"]), snap("zhihu", ["话题"])],
    });
    expect(out[0].daysOnBoard).toBe(1);
  });

  it("连续在榜天数逐日回溯，取各在榜平台里最长的那个", () => {
    const out = buildCrossPlatformTopics({
      snapshots: [snap("weibo", ["持续话题"]), snap("zhihu", ["持续话题"])],
      history: [
        history("weibo", "2026-07-27", ["持续话题"]),
        history("weibo", "2026-07-26", ["持续话题"]),
        // 微博到此为止（07-25 没有它）
        history("weibo", "2026-07-25", ["别的话题"]),
        // 知乎连了三天 → 取 3
        history("zhihu", "2026-07-27", ["持续话题"]),
        history("zhihu", "2026-07-26", ["持续话题"]),
        history("zhihu", "2026-07-25", ["持续话题"]),
      ],
    });
    expect(out[0].daysOnBoard).toBe(3);
  });

  it("历史中间缺一天算断，宁可少报也不虚报", () => {
    const out = buildCrossPlatformTopics({
      snapshots: [snap("weibo", ["话题"]), snap("zhihu", ["话题"])],
      history: [
        history("weibo", "2026-07-27", ["话题"]),
        // 07-26 整天没抓到（快照缺失），不能当成"仍在榜"
        history("weibo", "2026-07-25", ["话题"]),
        history("weibo", "2026-07-24", ["话题"]),
      ],
    });
    expect(out[0].daysOnBoard).toBe(1);
  });

  it("同平台重复出现同一话题时保留更好的名次", () => {
    const out = buildCrossPlatformTopics({
      snapshots: [
        snap("weibo", [["话题", 9], ["话题", 3]]),
        snap("zhihu", [["话题", 20]]),
      ],
    });
    expect(out[0].platformCount).toBe(2);
    expect(out[0].platforms.find((p) => p.platform === "weibo")?.rank).toBe(3);
  });

  it("limit 截断，且输出里没有任何合成分数字段", () => {
    const out = buildCrossPlatformTopics({
      snapshots: [
        snap("weibo", ["A", "B", "C"]),
        snap("zhihu", ["A", "B", "C"]),
      ],
      limit: 2,
    });
    expect(out).toHaveLength(2);
    const keys = Object.keys(out[0]).sort();
    expect(keys).toEqual([
      "bestRank",
      "daysOnBoard",
      "platformCount",
      "platforms",
      "title",
      "url",
    ]);
    // 计划明令不造合成分数：任何 score/heat/strength 字段出现即为回归
    expect(keys.some((k) => /score|heat|strength|weight/i.test(k))).toBe(false);
  });
});

describe("readTitleHistory", () => {
  const readerOf = (data: unknown, error: unknown = null) => {
    const calls: Array<[string, unknown]> = [];
    return {
      calls,
      rpc: async (fn: string, args?: Record<string, unknown>) => {
        calls.push([fn, args]);
        return { data, error };
      },
    };
  };

  it("带 lookback_days 调 hot_snapshot_titles，并归一化标题", async () => {
    const reader = readerOf([
      {
        platform: "weibo",
        captured_date: "2026-07-27",
        titles: ["#话题一#", "话题二"],
      },
    ]);

    const out = await readTitleHistory(reader, 7);

    expect(reader.calls).toEqual([["hot_snapshot_titles", { lookback_days: 7 }]]);
    expect(out[0].platform).toBe("weibo");
    expect(out[0].titles.has(normalizeTitle("话题一"))).toBe(true);
    expect(out[0].titles.has(normalizeTitle("话题二"))).toBe(true);
  });

  it("丢弃未知平台、非法日期与非字符串标题", async () => {
    const reader = readerOf([
      { platform: "twitter", captured_date: "2026-07-27", titles: ["x"] },
      { platform: "weibo", captured_date: "bad", titles: ["x"] },
      { platform: "weibo", captured_date: "2026-07-27", titles: ["ok", 42, null] },
      { platform: "zhihu", captured_date: "2026-07-27", titles: "not-array" },
    ]);

    const out = await readTitleHistory(reader, 7);
    expect(out).toHaveLength(2);
    expect(out[0].titles.size).toBe(1);
    expect(out[1].titles.size).toBe(0);
  });

  it("RPC 报错时抛带上下文的错误", async () => {
    await expect(
      readTitleHistory(readerOf(null, { message: "denied" }), 7),
    ).rejects.toThrow("读取热榜历史失败：denied");
  });
});
