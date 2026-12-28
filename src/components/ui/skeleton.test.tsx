import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";

import { Skeleton } from "./skeleton";

describe("Skeleton", () => {
  it("按 rows 铺行，行数就是唯一要调的参数", () => {
    const { container, rerender } = render(<Skeleton rows={3} />);
    expect(container.querySelectorAll(".skeleton-bar")).toHaveLength(3);

    rerender(<Skeleton rows={8} />);
    expect(container.querySelectorAll(".skeleton-bar")).toHaveLength(8);
  });

  it("末行短一截，否则一列等长的条读起来像表格而不像段落", () => {
    const { container } = render(<Skeleton rows={4} />);
    const bars = [...container.querySelectorAll(".skeleton-bar")];
    expect(bars.slice(0, 3).every((b) => b.className.includes("w-full"))).toBe(
      true,
    );
    expect(bars[3].className).toContain("w-[61%]");
  });

  it("只有一行时不缩短（单独一根短条看着像没加载完）", () => {
    const { container } = render(<Skeleton rows={1} />);
    expect(container.querySelector(".skeleton-bar")?.className).toContain(
      "w-full",
    );
  });

  it("aria-hidden 让读屏跳过（加载语义由外层承担）", () => {
    render(<Skeleton rows={2} data-testid="s" />);
    expect(screen.getByTestId("s")).toHaveAttribute("aria-hidden");
  });

  it("走 .skeleton-bar 扫光而不是 animate-pulse（多行同时呼吸像整块在闪）", () => {
    const { container } = render(<Skeleton rows={3} />);
    expect(container.querySelectorAll(".animate-pulse")).toHaveLength(0);
    expect(container.querySelectorAll(".skeleton-bar").length).toBeGreaterThan(0);
  });

  it("容器类名可由调用方给（间距按所在版式定，条子本身不定制）", () => {
    render(<Skeleton rows={2} className="px-3 py-2" data-testid="s" />);
    expect(screen.getByTestId("s").className).toContain("px-3 py-2");
  });
});
