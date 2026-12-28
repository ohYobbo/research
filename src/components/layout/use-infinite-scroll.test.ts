import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useRef } from "react";
import { useInfiniteScroll } from "./use-infinite-scroll";

/** 可手动触发的假 IntersectionObserver：记录构造参数、observe 目标与拆装次数 */
class FakeIO {
  static instances: FakeIO[] = [];
  targets: Element[] = [];
  disconnected = false;
  constructor(
    public cb: (entries: Array<{ isIntersecting: boolean }>) => void,
    public options?: IntersectionObserverInit,
  ) {
    FakeIO.instances.push(this);
  }
  observe(el: Element) {
    this.targets.push(el);
  }
  unobserve() {}
  disconnect() {
    this.disconnected = true;
  }
  takeRecords() {
    return [];
  }
  /** 模拟哨兵进入 / 离开视口 */
  fire(isIntersecting = true) {
    this.cb([{ isIntersecting }]);
  }
}

const latest = () => FakeIO.instances[FakeIO.instances.length - 1];

beforeEach(() => {
  FakeIO.instances = [];
  vi.stubGlobal("IntersectionObserver", FakeIO);
});
afterEach(() => vi.unstubAllGlobals());

/** root + target 都给真实 DOM 节点，hook 只认 ref.current */
function renderScroll(enabled: boolean, onReachEnd: () => void) {
  const root = document.createElement("div");
  const target = document.createElement("div");
  const view = renderHook(
    ({ on }: { on: boolean }) =>
      useInfiniteScroll({
        rootRef: useRef(root),
        targetRef: useRef(target),
        enabled: on,
        onReachEnd,
      }),
    { initialProps: { on: enabled } },
  );
  return { ...view, root, target };
}

describe("useInfiniteScroll", () => {
  it("enabled 时观察哨兵，root 取滚动容器并带提前量", () => {
    const onReachEnd = vi.fn();
    const { root, target } = renderScroll(true, onReachEnd);

    expect(FakeIO.instances).toHaveLength(1);
    expect(latest().targets).toEqual([target]);
    expect(latest().options?.root).toBe(root);
    expect(latest().options?.rootMargin).toBe("200px");
  });

  it("哨兵进入视口才回调；离开视口不回调", () => {
    const onReachEnd = vi.fn();
    renderScroll(true, onReachEnd);

    latest().fire(false);
    expect(onReachEnd).not.toHaveBeenCalled();

    latest().fire(true);
    expect(onReachEnd).toHaveBeenCalledTimes(1);
  });

  it("enabled=false 时不建 observer", () => {
    const onReachEnd = vi.fn();
    renderScroll(false, onReachEnd);
    expect(FakeIO.instances).toHaveLength(0);
  });

  it("enabled 由 false 转 true 会重新 observe（加载完能续下一页）", () => {
    const onReachEnd = vi.fn();
    const { rerender } = renderScroll(true, onReachEnd);
    const first = latest();

    // 加载中：断开
    rerender({ on: false });
    expect(first.disconnected).toBe(true);
    expect(FakeIO.instances).toHaveLength(1);

    // 加载完：新建 observer 重新观察 —— IO 对新 observe 的目标会立即回一次当前可见性，
    // 于是"哨兵一直在视口内"的场景也能继续翻页
    rerender({ on: true });
    expect(FakeIO.instances).toHaveLength(2);
    expect(latest().disconnected).toBe(false);
  });

  it("回调换新不重建 observer（避免每次渲染拆装监听），且触发的是最新回调", () => {
    const first = vi.fn();
    const second = vi.fn();
    const root = document.createElement("div");
    const target = document.createElement("div");
    const { rerender } = renderHook(
      ({ cb }: { cb: () => void }) =>
        useInfiniteScroll({
          rootRef: useRef(root),
          targetRef: useRef(target),
          enabled: true,
          onReachEnd: cb,
        }),
      { initialProps: { cb: first } },
    );

    rerender({ cb: second });
    expect(FakeIO.instances).toHaveLength(1);

    latest().fire();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("卸载时断开", () => {
    const { unmount } = renderScroll(true, vi.fn());
    unmount();
    expect(latest().disconnected).toBe(true);
  });

  it("环境没有 IntersectionObserver 时静默 no-op，不抛", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    expect(() => renderScroll(true, vi.fn())).not.toThrow();
  });
});
