// @vitest-environment node
// snapshots.ts 依赖 lib/supabase/admin（浏览器里调用要抛），必须在无 window 的环境下测。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  isSnapshotCurrent,
  loadHotSnapshots,
  persistHotSnapshots,
  readLatestSnapshots,
  resetHotRefreshStateForTest,
  type HotSnapshotReader,
  type HotSourceGroup,
} from "./snapshots";
import type { HotItem, HotSnapshot } from "./types";

const NOW = new Date("2026-07-27T04:00:00Z"); // 北京 12:00
const TODAY = "2026-07-27";

const item = (over: Partial<HotItem> = {}): HotItem => ({
  rank: 1,
  title: "某个热点话题",
  url: "https://example.com/1",
  hotLabel: "996237",
  publishedAt: "2026-07-27 11:00:28",
  ...over,
});

const row = (over: Record<string, unknown> = {}) => ({
  platform: "weibo",
  captured_date: TODAY,
  source: "hotSpot/getListByPlatformWithKeyword",
  items: [item()],
  item_count: 1,
  fetched_at: NOW.toISOString(),
  ...over,
});

const snapshot = (over: Partial<HotSnapshot> = {}): HotSnapshot => ({
  platform: "weibo",
  capturedDate: TODAY,
  source: "hotSpot/getListByPlatformWithKeyword",
  items: [item()],
  fetchedAt: NOW.toISOString(),
  ...over,
});

function readerOf(
  latest: unknown,
  error: unknown = null,
): HotSnapshotReader & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    rpc: async (fn) => {
      calls.push(fn);
      return { data: latest, error };
    },
  };
}

describe("readLatestSnapshots", () => {
  it("走 hot_snapshots_latest RPC，一次往返", async () => {
    const reader = readerOf([row(), row({ platform: "zhihu" })]);
    const out = await readLatestSnapshots(reader);
    expect(reader.calls).toEqual(["hot_snapshots_latest"]);
    expect(out.map((s) => s.platform)).toEqual(["weibo", "zhihu"]);
  });

  it("丢弃未知平台、非法日期、空 items 的行", async () => {
    const reader = readerOf([
      row({ platform: "twitter" }),
      row({ captured_date: "2026/07/27" }),
      row({ items: [] }),
      row({ items: "not-an-array" }),
      row({ platform: "douyin" }),
    ]);
    const out = await readLatestSnapshots(reader);
    expect(out.map((s) => s.platform)).toEqual(["douyin"]);
  });

  it("captured_date 带时间戳时截到日期部分", async () => {
    const reader = readerOf([row({ captured_date: "2026-07-27T00:00:00+08:00" })]);
    const out = await readLatestSnapshots(reader);
    expect(out[0].capturedDate).toBe(TODAY);
  });

  it("读出的条目仍做结构校验：无标题丢弃、危险协议链接置空", async () => {
    const reader = readerOf([
      row({
        items: [
          { rank: 1, title: "" },
          { rank: 2, title: "有标题", url: "javascript:alert(1)" },
        ],
      }),
    ]);
    const out = await readLatestSnapshots(reader);
    expect(out[0].items).toHaveLength(1);
    expect(out[0].items[0].url).toBe("");
  });

  it("RPC 报错时抛出带上下文的错误", async () => {
    const reader = readerOf(null, { message: "permission denied" });
    await expect(readLatestSnapshots(reader)).rejects.toThrow(
      "读取热榜快照失败：permission denied",
    );
  });
});

describe("isSnapshotCurrent", () => {
  it("实时榜必须是今天，小红书日榜允许滞后一天", () => {
    expect(isSnapshotCurrent(snapshot({ capturedDate: TODAY }), TODAY)).toBe(true);
    expect(isSnapshotCurrent(snapshot({ capturedDate: "2026-07-26" }), TODAY)).toBe(
      false,
    );
    const xhs = (d: string) =>
      snapshot({ platform: "xiaohongshu", capturedDate: d });
    expect(isSnapshotCurrent(xhs("2026-07-26"), TODAY)).toBe(true);
    expect(isSnapshotCurrent(xhs("2026-07-25"), TODAY)).toBe(false);
  });
});

describe("persistHotSnapshots", () => {
  it("空 items 的快照绝不落库——不调 Firestore", async () => {
    const createMock = vi.fn();
    const fakeDb = {
      collection: () => ({ doc: () => ({ create: createMock }) }),
    } as never;
    await expect(
      persistHotSnapshots([snapshot({ items: [] })], fakeDb),
    ).resolves.toBe(0);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("写快照使用确定性 ID platform_capturedDate + create()，ALREADY_EXISTS 视为幂等跳过", async () => {
    const docIds: string[] = [];
    const createMock = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(Object.assign(new Error("ALREADY_EXISTS"), { code: 6 }));
    const fakeDb = {
      collection: () => ({
        doc: (id: string) => {
          docIds.push(id);
          return { create: createMock };
        },
      }),
    } as never;

    const written = await persistHotSnapshots(
      [snapshot({ platform: "weibo" }), snapshot({ platform: "zhihu" })],
      fakeDb,
    );
    expect(docIds).toEqual([`weibo_${TODAY}`, `zhihu_${TODAY}`]);
    expect(written).toBe(1);
  });
});

describe("loadHotSnapshots", () => {
  type Deps = ReturnType<typeof depsOf>;

  /** 把 fetchGroup 卡在闸门后，用来验证调用方确实没等它 */
  function withGate(d: Deps): { release: () => void } {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const original = d.fetchGroup.getMockImplementation();
    d.fetchGroup.mockImplementation(async (group, ctx) => {
      await gate;
      return original ? original(group, ctx) : [];
    });
    return { release: () => release() };
  }

  const depsOf = () => {
    const fetched: Array<{ group: HotSourceGroup; budgetMs: number }> = [];
    const persisted: HotSnapshot[][] = [];
    return {
      fetched,
      persisted,
      fetchGroup: vi.fn(async (group: HotSourceGroup, ctx: { budgetMs: number }) => {
        fetched.push({ group, budgetMs: ctx.budgetMs });
        return group === "hotspot"
          ? [snapshot(), snapshot({ platform: "zhihu" })]
          : [snapshot({ platform: "xiaohongshu", capturedDate: "2026-07-26" })];
      }),
      persist: vi.fn(async (snaps: readonly HotSnapshot[]) => {
        persisted.push([...snaps]);
        return snaps.length;
      }),
    };
  };

  beforeEach(() => {
    resetHotRefreshStateForTest();
  });

  it("两组数据都是最新一天 → 一次外部请求都不发", async () => {
    const d = depsOf();
    const reader = readerOf([
      row(),
      row({ platform: "xiaohongshu", captured_date: "2026-07-26" }),
    ]);

    const out = await loadHotSnapshots({ reader, now: NOW, deps: d });

    expect(d.fetchGroup).not.toHaveBeenCalled();
    expect(out.pendingRefresh).toBeUndefined();
    expect(out.outdatedPlatforms).toEqual([]);
    expect(out.today).toBe(TODAY);
    expect(out.snapshots).toHaveLength(2);
  });

  it("有旧数据 → 立刻返回旧的，补抓交给后台（不阻塞）", async () => {
    const d = depsOf();
    // 把抓取闸住：只有「不等它」才可能先返回。瞬时 resolve 的 mock 证明不了非阻塞
    // （微任务顺序会让后台任务在断言前就跑完），必须靠这道闸。
    const gate = withGate(d);
    const reader = readerOf([
      row({ captured_date: "2026-07-25" }),
      row({ platform: "xiaohongshu", captured_date: "2026-07-26" }),
    ]);

    const out = await loadHotSnapshots({
      reader,
      now: NOW,
      allowSyncFetch: true,
      deps: d,
    });

    // 抓取还卡在闸门后面，旧数据已经给出去了
    expect(out.snapshots[0].capturedDate).toBe("2026-07-25");
    expect(out.outdatedPlatforms).toEqual(["weibo"]);
    expect(d.persist).not.toHaveBeenCalled();

    gate.release();
    await out.pendingRefresh;
    expect(d.fetched.map((f) => f.group)).toEqual(["hotspot"]);
    expect(d.fetched[0].budgetMs).toBe(40_000); // 后台预算
    expect(d.persisted).toHaveLength(1);
  });

  it("库里一条都没有 + 允许同步抓 → 同步补齐，并用同步（更紧的）预算", async () => {
    const d = depsOf();
    const reader = readerOf([]);

    const out = await loadHotSnapshots({
      reader,
      now: NOW,
      allowSyncFetch: true,
      deps: d,
    });

    expect(d.fetched.map((f) => f.group).sort()).toEqual(["hotspot", "xhs"]);
    expect(d.fetched.every((f) => f.budgetMs === 10_000)).toBe(true);
    expect(out.snapshots.map((s) => s.platform).sort()).toEqual([
      "weibo",
      "xiaohongshu",
      "zhihu",
    ]);
    // 同步已抓过的组不再排后台任务
    expect(out.pendingRefresh).toBeUndefined();
  });

  it("不允许同步抓时，空库也只排后台任务、立即返回空", async () => {
    const d = depsOf();
    const gate = withGate(d);
    const out = await loadHotSnapshots({ reader: readerOf([]), now: NOW, deps: d });

    // 空库也不阻塞：立即返回空，抓取全部丢给后台
    expect(out.snapshots).toEqual([]);
    expect(d.persist).not.toHaveBeenCalled();
    gate.release();
    await out.pendingRefresh;
    expect(d.fetched.map((f) => f.group).sort()).toEqual(["hotspot", "xhs"]);
    expect(d.fetched.every((f) => f.budgetMs === 40_000)).toBe(true);
  });

  it("并发请求共用同一次抓取（防惊群）", async () => {
    const d = depsOf();
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    d.fetchGroup.mockImplementation(async (group: HotSourceGroup) => {
      await gate;
      return group === "hotspot" ? [snapshot()] : [];
    });

    const runs = [1, 2, 3].map(() =>
      loadHotSnapshots({
        reader: readerOf([]),
        now: NOW,
        allowSyncFetch: true,
        deps: d,
      }),
    );
    release();
    await Promise.all(runs);

    // 3 个并发请求 × 2 组，但每组只真抓了一次
    expect(d.fetchGroup).toHaveBeenCalledTimes(2);
  });

  it("冷却期内的串行重试不再打上游——in-flight 去重只挡并发，挡不住连打", async () => {
    const d = depsOf();
    d.fetchGroup.mockImplementation(async () => []); // 永远抓不到，模拟上游滞后漂动

    await loadHotSnapshots({
      reader: readerOf([]),
      now: NOW,
      allowSyncFetch: true,
      deps: d,
    });
    expect(d.fetchGroup).toHaveBeenCalledTimes(2);

    // 第二次请求：数据仍然没有，但在冷却期内 → 一次都不抓
    const second = await loadHotSnapshots({
      reader: readerOf([]),
      now: NOW,
      allowSyncFetch: true,
      deps: d,
    });
    await second.pendingRefresh;
    expect(d.fetchGroup).toHaveBeenCalledTimes(2);
  });

  it("抓取抛错时降级为「用已有快照」，不把异常抛给调用方", async () => {
    const d = depsOf();
    d.fetchGroup.mockRejectedValue(new Error("Redfox API 请求超时"));

    const out = await loadHotSnapshots({
      reader: readerOf([row({ captured_date: "2026-07-20" })]),
      now: NOW,
      allowSyncFetch: true,
      deps: d,
    });
    await expect(out.pendingRefresh).resolves.toBeUndefined();
    expect(out.snapshots).toHaveLength(1);
  });

  it("读库失败也不抛：当空库处理并尝试补抓", async () => {
    const d = depsOf();
    const out = await loadHotSnapshots({
      reader: readerOf(null, { message: "boom" }),
      now: NOW,
      allowSyncFetch: true,
      deps: d,
    });
    expect(out.snapshots.length).toBeGreaterThan(0);
  });

  it("抓到的快照会落库，空结果不落库", async () => {
    const d = depsOf();
    d.fetchGroup.mockImplementation(async (group: HotSourceGroup) =>
      group === "hotspot" ? [snapshot()] : [],
    );

    await loadHotSnapshots({
      reader: readerOf([]),
      now: NOW,
      allowSyncFetch: true,
      deps: d,
    });

    expect(d.persist).toHaveBeenCalledTimes(1);
    expect(d.persisted[0].map((s) => s.platform)).toEqual(["weibo"]);
  });
});
