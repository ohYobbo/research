import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useRef } from "react";
import { useScrollToBottom } from "./use-scroll-to-bottom";

function makeEl(metrics: {
  scrollHeight: number;
  clientHeight: number;
  scrollTop?: number;
}) {
  const el = document.createElement("div");
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    value: metrics.scrollHeight,
  });
  Object.defineProperty(el, "clientHeight", {
    configurable: true,
    value: metrics.clientHeight,
  });
  el.scrollTop = metrics.scrollTop ?? 0;
  el.scrollTo = vi.fn();
  return el;
}

describe("useScrollToBottom", () => {
  it("距底超过阈值 → isAtBottom=false；滚到底 → true", () => {
    const el = makeEl({ scrollHeight: 1000, clientHeight: 100, scrollTop: 0 });
    const { result } = renderHook(() => useScrollToBottom(useRef(el)));

    act(() => {
      el.dispatchEvent(new Event("scroll"));
    });
    expect(result.current.isAtBottom).toBe(false);

    el.scrollTop = 900; // 1000 - 100，距底 0
    act(() => {
      el.dispatchEvent(new Event("scroll"));
    });
    expect(result.current.isAtBottom).toBe(true);
  });

  it("scrollToBottom 平滑滚到容器底部", () => {
    const el = makeEl({ scrollHeight: 500, clientHeight: 100 });
    const { result } = renderHook(() => useScrollToBottom(useRef(el)));
    act(() => result.current.scrollToBottom());
    expect(el.scrollTo).toHaveBeenCalledWith({ top: 500, behavior: "smooth" });
  });
});
