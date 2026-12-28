import { describe, it, expect } from "vitest";
import { isUuid, UUID_RE } from "./uuid";

describe("isUuid", () => {
  it("接受标准 UUID（大小写不敏感）", () => {
    expect(isUuid("11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isUuid("A9B8C7D6-E5F4-4321-9876-ABCDEF012345")).toBe(true);
  });

  it("拒绝非 UUID：短串 / 缺段 / 非法字符 / 非字符串", () => {
    expect(isUuid("conv1")).toBe(false);
    expect(isUuid("11111111-1111-4111-8111")).toBe(false);
    expect(isUuid("11111111-1111-4111-8111-11111111111g")).toBe(false);
    expect(isUuid(123)).toBe(false);
    expect(isUuid(null)).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });

  it("整串匹配（不允许前后缀夹带）", () => {
    expect(UUID_RE.test("x11111111-1111-4111-8111-111111111111")).toBe(false);
    expect(UUID_RE.test("11111111-1111-4111-8111-111111111111\n恶意行")).toBe(
      false,
    );
  });
});
