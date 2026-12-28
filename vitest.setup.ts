import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// jsdom 不提供 ResizeObserver；GlassSurface（react-bits）在 effect 里会用到，
// 补一个最小桩，避免引用了该组件的测试（如 PromptInput）在挂载时报错。
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

// jsdom 不提供 IntersectionObserver；侧栏会话列表的滚动加载（useInfiniteScroll）会用到。
// 这里只补一个不回调的空桩，保证挂载不炸；要驱动"哨兵进入视口"的测试请在用例里
// vi.stubGlobal 一个可手动触发的假实现（见 conversation-list.test.tsx / use-infinite-scroll.test.ts）。
if (!globalThis.IntersectionObserver) {
  globalThis.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
}

// jsdom 不提供 matchMedia；motion 的 useReducedMotion（TurnPager 用到）会调用它。
// 用 typeof 守卫：本 setup 对所有测试生效，node 环境（如 PDF 渲染测试）无 window。
if (typeof window !== "undefined" && !window.matchMedia) {
  window.matchMedia = ((query: string) => ({
    matches: false,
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

afterEach(() => cleanup());
