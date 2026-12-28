import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fetchXiaohongshuRankSnapshot } from "./redfox-xhs-rank";

const jsonResponse = (body: unknown, init?: { ok?: boolean; status?: number }) =>
  ({
    ok: init?.ok ?? true,
    status: init?.status ?? 200,
    json: async () => body,
  }) as unknown as Response;

const NOW = new Date("2026-07-27T04:00:00Z");

const note = (over: Record<string, unknown> = {}) => ({
  title: "男装品牌做的女装设计细节",
  desc: "#衬衫 #女装 #男装 #设计",
  userName: "喵哇摸娱记",
  publicTime: "2026-07-25 20:46:32",
  photoJumpUrl: "https://www.xiaohongshu.com/explore/6a64b027",
  coverUrl: "https://sns-img-hw.xhscdn.net/spectrum/abc",
  userHeadUrl: "https://sns-avatar-qc.xhscdn.com/avatar/abc.jpg",
  fans: "6w+",
  anaAdd: { addInteractiveount: "26w+", interactiveCount: "30w+" },
  ...over,
});

describe("fetchXiaohongshuRankSnapshot", () => {
  beforeEach(() => {
    process.env.REDFOX_API_KEY = "test-key";
  });
  afterEach(() => {
    delete process.env.REDFOX_API_KEY;
    vi.restoreAllMocks();
  });

  it("GET 带 rankDate 与默认分类", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonResponse({ code: 2000, data: [note()] }));

    await fetchXiaohongshuRankSnapshot("2026-07-26", { fetchImpl, now: NOW });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toContain(
      "https://redfox.hk/story/api/cozeSkill/getXhsCozeSkillDataOne?",
    );
    expect(url).toContain("rankDate=2026-07-26");
    expect(decodeURIComponent(url)).toContain("category=综合全部");
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>)["X-API-KEY"]).toBe("test-key");
    // GET 不带 body，也不该塞 content-type
    expect(init.body).toBeUndefined();
  });

  it("快照日期键用上游 rankDate，不用抓取日——滞后天数会漂", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonResponse({ code: 2000, data: [note()] }));

    const snap = await fetchXiaohongshuRankSnapshot("2026-07-25", {
      fetchImpl,
      now: NOW, // 抓取日是 07-27
    });

    expect(snap?.capturedDate).toBe("2026-07-25");
    expect(snap?.fetchedAt).toBe(NOW.toISOString());
    expect(snap?.platform).toBe("xiaohongshu");
  });

  it("名次按返回顺序（实探即按当日新增互动降序），热度取 addInteractiveount 原文", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        code: 2000,
        data: [
          note({ anaAdd: { addInteractiveount: "26w+" } }),
          note({ title: "第二条", anaAdd: { addInteractiveount: "5w+" } }),
        ],
      }),
    );

    const snap = await fetchXiaohongshuRankSnapshot("2026-07-26", {
      fetchImpl,
      now: NOW,
    });

    expect(snap?.items.map((i) => [i.rank, i.hotLabel])).toEqual([
      [1, "26w+"],
      [2, "5w+"],
    ]);
  });

  it("空榜返回 null——上游对当天会 code=2000 但 0 条，落库会被唯一键焊死", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonResponse({ code: 2000, data: [] }));

    const snap = await fetchXiaohongshuRankSnapshot("2026-07-27", {
      fetchImpl,
      now: NOW,
    });
    expect(snap).toBeNull();
  });

  it("丢弃封面/头像/粉丝等无关字段，摘要截断到 120 字", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        code: 2000,
        data: [note({ desc: "长".repeat(500) })],
      }),
    );

    const snap = await fetchXiaohongshuRankSnapshot("2026-07-26", {
      fetchImpl,
      now: NOW,
    });

    const serialized = JSON.stringify(snap);
    expect(serialized).not.toContain("coverUrl");
    expect(serialized).not.toContain("xhscdn");
    expect(serialized).not.toContain("fans");
    expect(snap?.items[0].excerpt).toHaveLength(120);
    expect(snap?.items[0].author).toBe("喵哇摸娱记");
  });

  it("非法 rankDate 与非数组 data 都抛错", async () => {
    const ok = vi
      .fn()
      .mockResolvedValue(jsonResponse({ code: 2000, data: [note()] }));
    await expect(
      fetchXiaohongshuRankSnapshot("2026/07/26", { fetchImpl: ok, now: NOW }),
    ).rejects.toThrow("rankDate 必须是 YYYY-MM-DD");
    expect(ok).not.toHaveBeenCalled();

    await expect(
      fetchXiaohongshuRankSnapshot("2026-07-26", {
        fetchImpl: vi
          .fn()
          .mockResolvedValue(jsonResponse({ code: 2000, data: { list: [] } })),
        now: NOW,
      }),
    ).rejects.toThrow("Redfox API 响应格式错误");
  });

  it("非法分类的上游业务错误如实抛出（3203，上游声明未扣积分）", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({ code: 3203, msg: "接口执行异常，积分未扣除: null" }),
    );
    await expect(
      fetchXiaohongshuRankSnapshot("2026-07-26", {
        fetchImpl,
        now: NOW,
        category: "不存在的分类",
      }),
    ).rejects.toThrow("Redfox API 业务错误");
  });
});
