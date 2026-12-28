import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Tooltip } from "./tooltip";

/** 桩成「hover + fine 指针」环境（setup 的全局桩固定 matches:false，此处按用例覆写） */
function stubHoverCapable(matches: boolean) {
  window.matchMedia = ((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() {
      return false;
    },
  })) as unknown as typeof window.matchMedia;
}

describe("Tooltip", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    stubHoverCapable(true);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function renderTrigger() {
    render(
      <Tooltip label="导出 PDF">
        <button type="button" aria-label="导出 PDF" />
      </Tooltip>,
    );
    return screen.getByRole("button", { name: "导出 PDF" });
  }

  it("hover 首次 500ms 延迟后显示，并挂 aria-describedby", () => {
    const btn = renderTrigger();
    fireEvent.mouseEnter(btn);
    act(() => vi.advanceTimersByTime(499));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(1));
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("导出 PDF");
    expect(btn).toHaveAttribute("aria-describedby", tip.id);
  });

  it("离开即藏；宽限期内再 hover 即时显示（无 500ms 延迟）", () => {
    const btn = renderTrigger();
    fireEvent.mouseEnter(btn);
    act(() => vi.advanceTimersByTime(500));
    expect(screen.getByRole("tooltip")).toBeInTheDocument();

    fireEvent.mouseLeave(btn);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    // 宽限期(1.5s)内：即时出现，不需要再等
    act(() => vi.advanceTimersByTime(300));
    fireEvent.mouseEnter(btn);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
  });

  it("键盘 focus 立即显示，blur 即藏", () => {
    const btn = renderTrigger();
    fireEvent.focus(btn);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.blur(btn);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("Esc 关闭；pointerdown（点击动作）即藏", () => {
    const btn = renderTrigger();
    fireEvent.focus(btn);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.focus(btn);
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    fireEvent.pointerDown(btn);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("触摸设备（无 hover 能力）hover 不显示", () => {
    stubHoverCapable(false);
    const btn = renderTrigger();
    fireEvent.mouseEnter(btn);
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("不覆盖触发器自身的事件处理器", () => {
    const onMouseEnter = vi.fn();
    render(
      <Tooltip label="x">
        <button type="button" aria-label="x" onMouseEnter={onMouseEnter} />
      </Tooltip>,
    );
    fireEvent.mouseEnter(screen.getByRole("button", { name: "x" }));
    expect(onMouseEnter).toHaveBeenCalledTimes(1);
  });
});
