import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { QuestionHeader } from "./question-header";

describe("QuestionHeader", () => {
  it("回显提问文本", () => {
    render(<QuestionHeader text="这家公司最新财报怎么样？" />);
    expect(screen.getByTestId("question-header")).toBeInTheDocument();
    expect(
      screen.getByText("这家公司最新财报怎么样？"),
    ).toBeInTheDocument();
  });

  it("以右对齐气泡呈现，文案带扫光（与回答正文区分）", () => {
    render(<QuestionHeader text="问题" />);
    // 容器为右对齐纵向布局（气泡与其上方附件 chip 都贴右）
    expect(screen.getByTestId("question-header").className).toContain(
      "items-end",
    );
    const textEl = screen.getByText("问题");
    // 文案叠加 ShinyText 扫光
    expect(textEl.className).toContain("shiny-text");
    // 文案父级气泡有独立底色与圆角
    const bubble = textEl.closest("div");
    expect(bubble?.className).toContain("bg-surface");
    expect(bubble?.className).toContain("rounded-2xl");
  });

  it("带附件时在气泡上方显示只读附件名", () => {
    render(
      <QuestionHeader
        text="员工年假多少"
        attachments={[{ id: "d1", name: "员工手册.txt" }]}
      />,
    );
    expect(screen.getByText("员工手册.txt")).toBeInTheDocument();
  });

  it("组件已 memo（流式期间 props 引用稳定时不随每 token 重渲染）", () => {
    expect((QuestionHeader as unknown as { $$typeof: symbol }).$$typeof).toBe(
      Symbol.for("react.memo"),
    );
  });
});
