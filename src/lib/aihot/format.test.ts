import { describe, it, expect } from "vitest";

import { formatRelativeTime } from "./format";

const NOW = new Date("2026-07-29T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("formatRelativeTime", () => {
  it("一分钟内算「刚刚」", () => {
    expect(formatRelativeTime(ago(0), NOW)).toBe("刚刚");
    expect(formatRelativeTime(ago(59_000), NOW)).toBe("刚刚");
  });

  it("上游时钟略快导致的负数差不显示成「-1 分钟前」", () => {
    expect(formatRelativeTime(ago(-5_000), NOW)).toBe("刚刚");
  });

  it("按分钟 / 小时 / 天逐级降精度", () => {
    expect(formatRelativeTime(ago(20 * MINUTE), NOW)).toBe("20 分钟前");
    expect(formatRelativeTime(ago(3 * HOUR), NOW)).toBe("3 小时前");
    expect(formatRelativeTime(ago(2 * DAY), NOW)).toBe("2 天前");
  });

  it("超过一周切回绝对日期（相对时间到这里已经比日期更难定位）", () => {
    expect(formatRelativeTime(ago(7 * DAY), NOW)).toBe("7 天前");
    expect(formatRelativeTime(ago(9 * DAY), NOW)).toBe("07-20");
  });

  it("日期按 Asia/Shanghai 算，不按 UTC", () => {
    // UTC 是 07-19 的深夜，上海已是 07-20
    expect(formatRelativeTime("2026-07-19T17:30:00.000Z", NOW)).toBe("07-20");
  });

  it("解析不了的时间戳返回空串，不在卡片上印 Invalid Date", () => {
    expect(formatRelativeTime("", NOW)).toBe("");
    expect(formatRelativeTime("不是时间", NOW)).toBe("");
  });
});
