import { afterEach, describe, expect, it, vi } from "vitest";
import { isWebkitSafari, isFirefox, isMacOS } from "./platform";

const UA = {
  macChrome:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
  macSafari:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
  winChrome:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
  firefox:
    "Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0",
  ipad: // iPadOS 13+ 默认桌面级 UA，含 "Macintosh"
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
};

function withUA(userAgent: string) {
  vi.stubGlobal("navigator", { userAgent });
}

afterEach(() => vi.unstubAllGlobals());

describe("lib/env/platform", () => {
  it("isMacOS：Mac 与 iPadOS 桌面级 UA 命中，Windows 不命中", () => {
    withUA(UA.macChrome);
    expect(isMacOS()).toBe(true);
    withUA(UA.ipad);
    expect(isMacOS()).toBe(true);
    withUA(UA.winChrome);
    expect(isMacOS()).toBe(false);
  });

  it("isWebkitSafari：Safari 命中，Chrome 系不命中", () => {
    withUA(UA.macSafari);
    expect(isWebkitSafari()).toBe(true);
    withUA(UA.macChrome);
    expect(isWebkitSafari()).toBe(false);
  });

  it("isFirefox：Firefox 命中，其它不命中", () => {
    withUA(UA.firefox);
    expect(isFirefox()).toBe(true);
    withUA(UA.winChrome);
    expect(isFirefox()).toBe(false);
  });

  it("SSR 安全：无 navigator 时全部返回 false", () => {
    vi.stubGlobal("navigator", undefined);
    expect(isMacOS()).toBe(false);
    expect(isWebkitSafari()).toBe(false);
    expect(isFirefox()).toBe(false);
  });
});
