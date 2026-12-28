import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";

// 受控 rAF：手动 flush 帧。cancel 必须真正移除回调（浏览器语义）——
// no-op 的话 hook 里已取消的陈旧帧仍会执行，测试行为与真实环境背离。
let rafId = 0;
const rafCallbacks = new Map<number, FrameRequestCallback>();
beforeEach(() => {
  rafId = 0;
  rafCallbacks.clear();
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    rafCallbacks.set(++rafId, cb);
    return rafId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    rafCallbacks.delete(id);
  });
});
afterEach(() => vi.unstubAllGlobals());

function flushFrames(n: number) {
  for (let i = 0; i < n; i++) {
    const first = rafCallbacks.entries().next().value;
    if (!first) return;
    rafCallbacks.delete(first[0]);
    act(() => first[1](performance.now()));
  }
}

vi.mock("motion/react", () => ({ useReducedMotion: () => false }));

import { useTypewriter } from "./use-typewriter";

describe("useTypewriter", () => {
  it("active 时按帧推进揭示，最终追上全文", () => {
    const { result } = renderHook(() =>
      useTypewriter("abcdef", true, { charsPerFrame: 2 }),
    );
    expect(result.current).toBe("");
    flushFrames(1);
    expect(result.current).toBe("ab");
    flushFrames(1);
    expect(result.current).toBe("abcd");
    flushFrames(1);
    expect(result.current).toBe("abcdef");
  });

  it("active=false 时立即全量（不依赖帧）", () => {
    const { result } = renderHook(() => useTypewriter("hello", false));
    expect(result.current).toBe("hello");
  });

  it("text 增长后继续追赶", () => {
    const { result, rerender } = renderHook(
      ({ t }) => useTypewriter(t, true, { charsPerFrame: 2 }),
      { initialProps: { t: "ab" } },
    );
    flushFrames(1);
    expect(result.current).toBe("ab");
    rerender({ t: "abcd" });
    flushFrames(1);
    expect(result.current).toBe("abcd");
  });

  it("按码点揭示，不切坏多字节字符", () => {
    const { result } = renderHook(() =>
      useTypewriter("你好世界", true, { charsPerFrame: 1 }),
    );
    flushFrames(1);
    expect(result.current).toBe("你");
  });

  it("积压大时动态提速（每帧至少清积压的 1/30），不再恒速越拖越远", () => {
    const text = "x".repeat(300);
    const { result } = renderHook(() =>
      useTypewriter(text, true, { charsPerFrame: 2 }),
    );
    // 首帧积压 300 → 步长 max(2, ceil(300/30)) = 10
    flushFrames(1);
    expect(result.current.length).toBe(10);
    // 次帧积压 290 → 步长 10
    flushFrames(1);
    expect(result.current.length).toBe(20);
  });

  it("积压收敛后回落巡航速度", () => {
    const { result } = renderHook(() =>
      useTypewriter("abcdefgh", true, { charsPerFrame: 2 }),
    );
    // 积压 8 → ceil(8/30)=1 < 2，仍按巡航 2 字/帧
    flushFrames(1);
    expect(result.current).toBe("ab");
  });

  it("text 变短（新一轮清空）→ 重置从头揭示，不残留上一轮前缀", () => {
    const { result, rerender } = renderHook(
      ({ t }) => useTypewriter(t, true, { charsPerFrame: 2 }),
      { initialProps: { t: "abcdef" } },
    );
    flushFrames(2);
    expect(result.current).toBe("abcd");
    // 新一轮：清空后再增长
    rerender({ t: "" });
    expect(result.current).toBe("");
    rerender({ t: "xy" });
    flushFrames(1);
    expect(result.current).toBe("xy");
  });
});
