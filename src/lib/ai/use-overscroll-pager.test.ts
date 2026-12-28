import { describe, it, expect } from "vitest";
import { overscrollDirection, dampedOffset } from "./use-overscroll-pager";

describe("overscrollDirection", () => {
  it("到顶继续上滑且可上翻 → -1", () => {
    expect(overscrollDirection(true, false, -10, true, true)).toBe(-1);
  });

  it("到底继续下滑且可下翻 → 1", () => {
    expect(overscrollDirection(false, true, 10, true, true)).toBe(1);
  });

  it("未到边缘 → 0（交还原生滚动）", () => {
    expect(overscrollDirection(false, false, -10, true, true)).toBe(0);
    expect(overscrollDirection(false, false, 10, true, true)).toBe(0);
  });

  it("到顶但已是首轮（不可上翻）→ 0", () => {
    expect(overscrollDirection(true, false, -10, false, true)).toBe(0);
  });

  it("到底但已是末轮（不可下翻）→ 0", () => {
    expect(overscrollDirection(false, true, 10, true, false)).toBe(0);
  });

  it("到顶但方向是下滑 → 0", () => {
    expect(overscrollDirection(true, false, 10, true, true)).toBe(0);
  });
});

describe("dampedOffset", () => {
  it("上滑(acc<0) → 正向位移、带阻尼系数", () => {
    expect(dampedOffset(-100, 0.25, 120)).toBe(25);
  });

  it("下滑(acc>0) → 负向位移", () => {
    expect(dampedOffset(100, 0.25, 120)).toBe(-25);
  });

  it("超过上限则封顶", () => {
    expect(dampedOffset(-1000, 0.25, 120)).toBe(120);
    expect(dampedOffset(1000, 0.25, 120)).toBe(-120);
  });
});
