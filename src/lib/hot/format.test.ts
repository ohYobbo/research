import { describe, it, expect } from "vitest";
import { formatHotValue } from "./format";

describe("formatHotValue", () => {
  it("纯数字按万归一，百万级不留小数", () => {
    // 微博：996237 → 99.6 万
    expect(formatHotValue("996237")).toBe("99.6万热度");
    // 百度：790 万，小数没有信息量
    expect(formatHotValue("7904888")).toBe("790万热度");
    expect(formatHotValue("3,456,789")).toBe("346万热度");
  });

  it("上游已是万/亿/w 的按原单位换算，不重复放大", () => {
    expect(formatHotValue("98 万热度")).toBe("98万热度");
    expect(formatHotValue("98万")).toBe("98万热度");
    expect(formatHotValue("1.2亿")).toBe("12000万热度");
    expect(formatHotValue("12.3w")).toBe("12.3万热度");
  });

  it("上游的「+」是「以上」的意思，必须保留", () => {
    // 小红书当日新增互动量常见形态
    expect(formatHotValue("20w+")).toBe("20万+热度");
    expect(formatHotValue("26W+")).toBe("26万+热度");
  });

  it("不足 1 万不硬凑成 0.0 万（四舍五入成谎话）", () => {
    expect(formatHotValue("88")).toBe("88热度");
    expect(formatHotValue("6600")).toBe("6600热度");
  });

  it("解析不了的原样透出，绝不编数字", () => {
    expect(formatHotValue("热搜")).toBe("热搜");
    expect(formatHotValue("—")).toBe("—");
    expect(formatHotValue("")).toBe("");
    expect(formatHotValue("   ")).toBe("");
  });

  it("负数/非法值不当成 0，原样透出", () => {
    expect(formatHotValue("-5")).toBe("-5");
  });
});
