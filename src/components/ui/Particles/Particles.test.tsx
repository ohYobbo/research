import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";

// jsdom 无 WebGL——正好覆盖降级路径：Renderer 构造抛错不能拖垮页面
const rendererCtor = vi.hoisted(() => vi.fn());
vi.mock("ogl", () => ({
  Renderer: class {
    constructor() {
      rendererCtor();
      throw new Error("WebGL unavailable");
    }
  },
  Camera: class {},
  Geometry: class {},
  Program: class {},
  Mesh: class {},
}));

import Particles from "./Particles";

function stubMatchMedia(matches: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches })),
  );
}

beforeEach(() => rendererCtor.mockClear());
afterEach(() => vi.unstubAllGlobals());

describe("Particles 降级", () => {
  it("WebGL 初始化抛错 → 静默降级（容器保留、无 canvas、页面不白屏）", () => {
    stubMatchMedia(false);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { container } = render(<Particles className="bg" />);
    warnSpy.mockRestore();
    const root = container.querySelector(".particles-container");
    expect(root).not.toBeNull();
    expect(root!.querySelector("canvas")).toBeNull();
    expect(rendererCtor).toHaveBeenCalledTimes(1);
  });

  it("prefers-reduced-motion: reduce → 跳过 WebGL（不构造 Renderer）", () => {
    stubMatchMedia(true);
    const { container } = render(<Particles className="bg" />);
    expect(container.querySelector(".particles-container")).not.toBeNull();
    expect(rendererCtor).not.toHaveBeenCalled();
  });
});
