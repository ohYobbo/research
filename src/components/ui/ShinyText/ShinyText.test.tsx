import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import ShinyText from "./ShinyText";

describe("ShinyText", () => {
  it("渲染文本并带 shiny-text 类", () => {
    render(<ShinyText text="扫光文案" />);
    const el = screen.getByText("扫光文案");
    expect(el.className).toContain("shiny-text");
    expect(el.className).not.toContain("shiny-text--off");
  });

  it("disabled 时加 off 修饰类（回落静态）", () => {
    render(<ShinyText text="静态" disabled />);
    expect(screen.getByText("静态").className).toContain("shiny-text--off");
  });

  it("speed 控制扫光时长", () => {
    render(<ShinyText text="快" speed={2} />);
    expect(screen.getByText("快").style.animationDuration).toBe("2s");
  });

  it("baseColor / sheenColor 注入为 CSS 变量", () => {
    render(<ShinyText text="t" baseColor="red" sheenColor="blue" />);
    const el = screen.getByText("t");
    expect(el.style.getPropertyValue("--shiny-base")).toBe("red");
    expect(el.style.getPropertyValue("--shiny-sheen")).toBe("blue");
  });
});
