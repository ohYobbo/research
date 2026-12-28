import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { searchXiaohongshuHotNotes } from "./redfox-xiaohongshu";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("searchXiaohongshuHotNotes", () => {
  beforeEach(() => {
    vi.stubEnv("REDFOX_API_KEY", "redfox-test-key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("用服务端密钥和受控分页请求 Redfox", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({ code: 2000, data: { total: 0, articles: [] } }),
    );

    await searchXiaohongshuHotNotes(
      { keyword: "减脂餐" },
      { fetchImpl, now: new Date("2026-07-24T12:00:00Z") },
    );

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://redfox.hk/story/api/xhs/search/search");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "content-type": "application/json",
      "X-API-KEY": "redfox-test-key",
    });
    const body = JSON.parse(init.body);
    expect(body).toEqual({
      keyword: "减脂餐",
      pageNum: 1,
      pageSize: 50,
      startDate: "2026-07-17",
      endDate: "2026-07-24",
      source: "datahub-research-xiaohongshu-write",
    });
    expect(init.body).not.toContain("redfox-test-key");
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("规范化文章字段、互动数字和安全链接", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({
        code: 2000,
        data: {
          keyword: "护肤",
          total: 1,
          articles: [
            {
              id: "note-1",
              title: "标题",
              desc: "正文",
              authorId: "author-1",
              authorNickname: "作者",
              createTime: "2026-07-20 12:00:00",
              shareInfoLink: "javascript:alert(1)",
              interactiveCount: "1.5w",
              likedCount: "12,345",
              collectedCount: 800,
              commentsCount: null,
              sharedCount: "44",
              totalScore: "11.5",
              relevanceScore: 10,
              popularityScore: 1,
              recencyScore: 0.5,
            },
          ],
        },
      }),
    );

    const out = await searchXiaohongshuHotNotes(
      { keyword: "护肤" },
      { fetchImpl, now: new Date("2026-07-24T12:00:00Z") },
    );

    expect(out.keyword).toBe("护肤");
    expect(out.total).toBe(1);
    expect(out.dateRange).toEqual({
      startDate: "2026-07-17",
      endDate: "2026-07-24",
    });
    expect(out.items[0]).toMatchObject({
      noteId: "note-1",
      title: "标题",
      desc: "正文",
      authorNickname: "作者",
      noteLink: "https://www.xiaohongshu.com/explore/note-1",
      authorLink:
        "https://www.xiaohongshu.com/user/profile/author-1",
      interactiveCount: 15000,
      likedCount: 12345,
      collectedCount: 800,
      commentsCount: 0,
      sharedCount: 44,
      totalScore: 11.5,
    });
  });

  it("限制单篇正文和工具结果总长度", async () => {
    const articles = Array.from({ length: 50 }, (_, i) => ({
      id: `note-${i}`,
      title: `标题${i}`,
      desc: "长".repeat(5000),
    }));
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonResponse({ code: 2000, data: { total: 50, articles } }),
    );

    const out = await searchXiaohongshuHotNotes(
      { keyword: "长内容" },
      { fetchImpl, now: new Date("2026-07-24T12:00:00Z") },
    );

    expect(out.items[0].desc.length).toBeLessThanOrEqual(800);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(48_000);
  });

  it("拒绝空关键词、非法日期和超过最近 30 天的范围", async () => {
    const options = {
      fetchImpl: vi.fn(),
      now: new Date("2026-07-24T12:00:00Z"),
    };
    await expect(
      searchXiaohongshuHotNotes({ keyword: " " }, options),
    ).rejects.toThrow(/keyword/);
    await expect(
      searchXiaohongshuHotNotes(
        { keyword: "护肤", startDate: "2026-07-32" },
        options,
      ),
    ).rejects.toThrow(/startDate/);
    await expect(
      searchXiaohongshuHotNotes(
        { keyword: "护肤", startDate: "2026-06-01" },
        options,
      ),
    ).rejects.toThrow(/30 天/);
  });

  it("缺少密钥、HTTP 错误、业务错误和非法响应均抛稳定错误", async () => {
    vi.stubEnv("REDFOX_API_KEY", "");
    await expect(
      searchXiaohongshuHotNotes(
        { keyword: "护肤" },
        { fetchImpl: vi.fn(), now: new Date("2026-07-24T12:00:00Z") },
      ),
    ).rejects.toThrow(/REDFOX_API_KEY/);

    vi.stubEnv("REDFOX_API_KEY", "redfox-test-key");
    await expect(
      searchXiaohongshuHotNotes(
        { keyword: "护肤" },
        {
          fetchImpl: vi.fn().mockResolvedValue(new Response("", { status: 401 })),
          now: new Date("2026-07-24T12:00:00Z"),
        },
      ),
    ).rejects.toThrow(/401/);
    await expect(
      searchXiaohongshuHotNotes(
        { keyword: "护肤" },
        {
          fetchImpl: vi
            .fn()
            .mockResolvedValue(jsonResponse({ code: 4001, msg: "bad key" })),
          now: new Date("2026-07-24T12:00:00Z"),
        },
      ),
    ).rejects.toThrow(/业务错误/);
    await expect(
      searchXiaohongshuHotNotes(
        { keyword: "护肤" },
        {
          fetchImpl: vi.fn().mockResolvedValue(jsonResponse({ code: 2000 })),
          now: new Date("2026-07-24T12:00:00Z"),
        },
      ),
    ).rejects.toThrow(/响应格式/);
  });

  it("到达超时预算后中止请求且不重试", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );

    const pending = searchXiaohongshuHotNotes(
      { keyword: "护肤" },
      {
        fetchImpl,
        now: new Date("2026-07-24T12:00:00Z"),
        timeoutMs: 20,
      },
    );
    const rejection = expect(pending).rejects.toThrow(/超时/);
    await vi.advanceTimersByTimeAsync(20);

    await rejection;
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
