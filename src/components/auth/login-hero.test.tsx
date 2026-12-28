import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { LoginHero } from "./login-hero";

// jsdom 只断言内容齐全；响应式字号与 stagger 动画归 Playwright 走查。
describe("LoginHero", () => {
  it("品牌行、大标题、副句、三能力齐全", () => {
    render(<LoginHero />);

    expect(screen.getByAltText("AiHead")).toBeInTheDocument();
    expect(screen.getByText("AiHead")).toBeInTheDocument();

    expect(
      screen.getByRole("heading", { level: 1, name: "深入研究，落笔成文" }),
    ).toBeInTheDocument();
    expect(screen.getByText("研究沉为判断，判断写成内容。")).toBeInTheDocument();

    for (const title of ["深入研究", "小红书笔记", "公众号长文"]) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });
});
