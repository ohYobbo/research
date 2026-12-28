// @vitest-environment node
// 依赖链上有 lib/supabase/admin（浏览器里调用要抛），必须在无 window 的环境下测。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 抓取路径整体拦掉：本文件测的是「读库 → 组装」，不该真打上游。
const upstream = {
  hotspot: vi.fn(async () => [] as unknown[]),
  xhs: vi.fn(async () => null as unknown),
};
vi.mock("@/lib/search/redfox-hotspot", () => ({
  fetchHotSpotSnapshots: () => upstream.hotspot(),
}));
vi.mock("@/lib/search/redfox-xhs-rank", () => ({
  fetchXiaohongshuRankSnapshot: () => upstream.xhs(),
}));

import { createCharBudget } from "@/lib/search/budget";

import { queryHotTopics } from "./query";
import { resetHotRefreshStateForTest } from "./snapshots";

const NOW = new Date("2026-07-27T04:00:00Z");
const TODAY = "2026-07-27";

const boardRow = (
  platform: string,
  titles: string[],
  capturedDate = TODAY,
  extra: Record<string, unknown> = {},
) => ({
  platform,
  captured_date: capturedDate,
  source: "test",
  item_count: titles.length,
  fetched_at: NOW.toISOString(),
  items: titles.map((title, i) => ({
    rank: i + 1,
    title,
    url: `https://example.com/${i}`,
    hotLabel: platform === "zhihu" ? "98 万热度" : "7904888",
    publishedAt: "2026-07-27 10:00:00",
    ...extra,
  })),
});

function readerOf(latest: unknown[], titles: unknown[] = []) {
  const calls: string[] = [];
  return {
    calls,
    rpc: async (fn: string) => {
      calls.push(fn);
      if (fn === "hot_snapshots_latest") return { data: latest, error: null };
      if (fn === "hot_snapshot_titles") return { data: titles, error: null };
      return { data: null, error: { message: `未知 RPC ${fn}` } };
    },
  };
}

describe("queryHotTopics", () => {
  beforeEach(() => {
    resetHotRefreshStateForTest();
    upstream.hotspot.mockClear();
    upstream.xhs.mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("按平台分榜返回，条目按名次排序，平台顺序固定", async () => {
    const out = await queryHotTopics(
      {},
      {
        reader: readerOf([
          boardRow("zhihu", ["知乎第一", "知乎第二"]),
          boardRow("weibo", ["微博第一"]),
        ]),
        now: NOW,
      },
    );

    // HOT_PLATFORMS 里微博在知乎前面
    expect(out.boards.map((b) => b.platform)).toEqual(["weibo", "zhihu"]);
    expect(out.boards[1].items.map((i) => i.rank)).toEqual([1, 2]);
    expect(out.boards[0].label).toBe("微博");
    expect(out.today).toBe(TODAY);
  });

  it("每个榜带自己的数据日期与是否最新，coverage 点名不是最新的那些", async () => {
    const out = await queryHotTopics(
      {},
      {
        reader: readerOf([
          boardRow("weibo", ["旧榜"], "2026-07-25"),
          boardRow("zhihu", ["新榜"], TODAY),
        ]),
        now: NOW,
      },
    );

    const weibo = out.boards.find((b) => b.platform === "weibo")!;
    expect(weibo.dataDate).toBe("2026-07-25");
    expect(weibo.current).toBe(false);
    expect(out.coverage).toContain("微博 2026-07-25");
    expect(out.coverage).toContain("不是最新一天的数据");
    expect(out.boards.find((b) => b.platform === "zhihu")!.current).toBe(true);
  });

  it("小红书滞后一天算最新，且 coverage 说明这是数据源特性", async () => {
    const out = await queryHotTopics(
      {},
      {
        reader: readerOf([
          boardRow("xiaohongshu", ["笔记"], "2026-07-26", {
            author: "某人",
            excerpt: "#标签",
          }),
        ]),
        now: NOW,
      },
    );

    expect(out.boards[0].current).toBe(true);
    expect(out.boards[0].items[0].author).toBe("某人");
    expect(out.boards[0].items[0].excerpt).toBe("#标签");
    expect(out.coverage).toContain("小红书日榜上游有滞后");
  });

  it("coverage 明确禁止跨平台比较热度（各平台单位不同）", async () => {
    const out = await queryHotTopics(
      {},
      { reader: readerOf([boardRow("zhihu", ["话题"])]), now: NOW },
    );
    expect(out.boards[0].items[0].hot).toBe("98 万热度");
    expect(out.coverage).toContain("不要拿来跨平台比较或加总");
  });

  it("缺失平台在 coverage 里如实列出，并要求不要推测", async () => {
    const out = await queryHotTopics(
      { platforms: ["weibo", "douyin"] },
      { reader: readerOf([boardRow("weibo", ["话题"])]), now: NOW },
    );

    expect(out.boards.map((b) => b.platform)).toEqual(["weibo"]);
    expect(out.coverage).toContain("抖音");
    expect(out.coverage).toContain("不要推测");
  });

  it("platforms 过滤只返回被点名的平台", async () => {
    const out = await queryHotTopics(
      { platforms: ["zhihu"] },
      {
        reader: readerOf([
          boardRow("weibo", ["微博"]),
          boardRow("zhihu", ["知乎"]),
        ]),
        now: NOW,
      },
    );
    expect(out.boards.map((b) => b.platform)).toEqual(["zhihu"]);
  });

  it("topN 限制每平台条数，上限 50", async () => {
    const titles = Array.from({ length: 50 }, (_, i) => `话题${i}`);
    const reader = () => readerOf([boardRow("weibo", titles)]);

    expect(
      (await queryHotTopics({ topN: 3 }, { reader: reader(), now: NOW }))
        .boards[0].items,
    ).toHaveLength(3);
    expect(
      (await queryHotTopics({ topN: 999 }, { reader: reader(), now: NOW }))
        .boards[0].items,
    ).toHaveLength(50);
  });

  it("跨平台话题带在榜平台数与连续在榜天数", async () => {
    const out = await queryHotTopics(
      {},
      {
        reader: readerOf(
          [
            boardRow("weibo", ["共同话题", "微博独有"]),
            boardRow("zhihu", ["共同话题"]),
          ],
          [
            { platform: "weibo", captured_date: TODAY, titles: ["共同话题"] },
            {
              platform: "weibo",
              captured_date: "2026-07-26",
              titles: ["共同话题"],
            },
          ],
        ),
        now: NOW,
      },
    );

    expect(out.crossPlatformTopics).toHaveLength(1);
    expect(out.crossPlatformTopics[0]).toMatchObject({
      title: "共同话题",
      platformCount: 2,
      bestRank: 1,
      daysOnBoard: 2,
    });
  });

  it("历史 RPC 挂掉时照常返回榜单，只是连续天数退化为 1", async () => {
    const reader = {
      rpc: async (fn: string) =>
        fn === "hot_snapshots_latest"
          ? {
              data: [
                boardRow("weibo", ["共同话题"]),
                boardRow("zhihu", ["共同话题"]),
              ],
              error: null,
            }
          : { data: null, error: { message: "function does not exist" } },
    };

    const out = await queryHotTopics({}, { reader, now: NOW });
    expect(out.boards).toHaveLength(2);
    expect(out.crossPlatformTopics[0].daysOnBoard).toBe(1);
  });

  it("空库时不抛错，coverage 明确要求别编榜单", async () => {
    const out = await queryHotTopics({}, { reader: readerOf([]), now: NOW });

    expect(out.boards).toEqual([]);
    expect(out.crossPlatformTopics).toEqual([]);
    expect(out.coverage).toContain("暂无任何数据");
    expect(out.coverage).toContain("不要凭记忆编造榜单");
  });

  it("预算吃紧时各平台一起丢榜尾，而不是靠后的平台一条都拿不到", async () => {
    // 各平台标题互不相同 → 无跨平台话题，本例只考察榜单条目的交错裁剪
    const titles = (p: string) =>
      Array.from({ length: 30 }, (_, i) => `${p}话题${i}`);
    const out = await queryHotTopics(
      { topN: 30 },
      {
        reader: readerOf([
          boardRow("weibo", titles("微博")),
          boardRow("zhihu", titles("知乎")),
          boardRow("douyin", titles("抖音")),
        ]),
        now: NOW,
        budget: createCharBudget(2_500),
      },
    );

    expect(out.crossPlatformTopics).toEqual([]);
    expect(out.boards).toHaveLength(3);
    for (const board of out.boards) {
      expect(board.items.length).toBeGreaterThan(0);
      expect(board.items.length).toBeLessThan(30);
    }
    expect(out.coverage).toContain("部分榜单条目已截断");
  });

  it("跨平台话题也从共享池扣额度（不能白占上下文不记账）", async () => {
    const titles = Array.from({ length: 20 }, (_, i) => `共同话题${i}`);
    const budget = createCharBudget(48_000);
    const before = budget.remaining();

    const out = await queryHotTopics(
      { topN: 20 },
      {
        reader: readerOf([boardRow("weibo", titles), boardRow("zhihu", titles)]),
        now: NOW,
        budget,
      },
    );

    expect(out.crossPlatformTopics.length).toBeGreaterThan(0);
    const topicsChars = JSON.stringify(out.crossPlatformTopics).length;
    const boardsChars = JSON.stringify(out.boards).length;
    // 两段都记了账：扣减量不小于跨平台话题那一段
    expect(before - budget.remaining()).toBeGreaterThanOrEqual(topicsChars);
    expect(before - budget.remaining()).toBeGreaterThanOrEqual(
      topicsChars + boardsChars - 200,
    );
  });

  it("与其他 untrusted 工具共享预算池：池空后拿不到条目", async () => {
    const budget = createCharBudget(10);
    const out = await queryHotTopics(
      {},
      { reader: readerOf([boardRow("weibo", ["话题"])]), now: NOW, budget },
    );
    expect(out.boards).toEqual([]);
  });

  it("后台补抓交给 scheduleBackground，而不是浮空 promise", async () => {
    const scheduled: Array<Promise<void>> = [];
    const out = await queryHotTopics(
      {},
      {
        reader: readerOf([boardRow("weibo", ["旧榜"], "2026-07-20")]),
        now: NOW,
        scheduleBackground: (task) => scheduled.push(task),
      },
    );

    expect(out.boards[0].dataDate).toBe("2026-07-20");
    expect(scheduled).toHaveLength(1);
    await expect(scheduled[0]).resolves.toBeUndefined();
  });

  it("数据已是最新一天时一次上游请求都不发", async () => {
    await queryHotTopics(
      {},
      {
        reader: readerOf([
          boardRow("weibo", ["话题"]),
          boardRow("xiaohongshu", ["笔记"], "2026-07-26"),
        ]),
        now: NOW,
        allowSyncFetch: true,
      },
    );
    expect(upstream.hotspot).not.toHaveBeenCalled();
    expect(upstream.xhs).not.toHaveBeenCalled();
  });
});
