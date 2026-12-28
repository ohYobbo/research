import { describe, expect, it } from "vitest";

import { daysBetween, isYmd, shanghaiDate, shiftYmd } from "./date";

describe("热榜日期键", () => {
  it("按 Asia/Shanghai 取日历日，UTC 前一日晚间已算作次日", () => {
    // UTC 2026-07-26 17:00 = 北京 2026-07-27 01:00
    expect(shanghaiDate(new Date("2026-07-26T17:00:00Z"))).toBe("2026-07-27");
    // UTC 2026-07-26 15:59 = 北京 2026-07-26 23:59
    expect(shanghaiDate(new Date("2026-07-26T15:59:00Z"))).toBe("2026-07-26");
  });

  it("shiftYmd 跨月跨年跨闰日都按日历走", () => {
    expect(shiftYmd("2026-07-27", -1)).toBe("2026-07-26");
    expect(shiftYmd("2026-08-01", -1)).toBe("2026-07-31");
    expect(shiftYmd("2026-01-01", -1)).toBe("2025-12-31");
    expect(shiftYmd("2024-02-28", 1)).toBe("2024-02-29");
    expect(shiftYmd("2026-07-27", 0)).toBe("2026-07-27");
  });

  it("非法日期格式抛错而不是静默产出垃圾键", () => {
    expect(() => shiftYmd("2026-7-27", -1)).toThrow("日期必须是 YYYY-MM-DD");
    expect(() => shiftYmd("", -1)).toThrow();
    expect(isYmd("2026-07-27")).toBe(true);
    expect(isYmd("2026/07/27")).toBe(false);
    expect(isYmd(20260727)).toBe(false);
  });

  it("daysBetween 给出日历天差", () => {
    expect(daysBetween("2026-07-27", "2026-07-26")).toBe(1);
    expect(daysBetween("2026-07-27", "2026-07-27")).toBe(0);
    expect(daysBetween("2026-07-26", "2026-07-27")).toBe(-1);
    expect(daysBetween("2026-08-01", "2026-07-25")).toBe(7);
  });
});
