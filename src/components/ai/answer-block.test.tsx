import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { AnswerBlock } from "./answer-block";

describe("AnswerBlock", () => {
  it("渲染回答文本", () => {
    render(<AnswerBlock text="这是回答" streaming={false} />);
    expect(screen.getByTestId("answer-block")).toHaveTextContent("这是回答");
  });

  it("以 Markdown 渲染（加粗带 data-streamdown=strong 标记）", () => {
    render(<AnswerBlock text="这是**重点**" streaming={false} />);
    expect(screen.getByText("重点").getAttribute("data-streamdown")).toBe("strong");
  });

  it("正文含 [n] 时渲染内联来源标签，且不在底部展示来源列表", () => {
    render(
      <AnswerBlock
        text="见[1]"
        streaming={false}
        sources={[{ index: 1, title: "A", url: "https://a.com" }]}
      />,
    );
    // 底部来源列表已移除
    expect(screen.queryByTestId("source-list")).toBeNull();
    // 正文内联标签直接链到来源 url
    expect(screen.getByTestId("citation-1")).toHaveAttribute(
      "href",
      "https://a.com",
    );
  });

  it("无 sources 时正常渲染、无来源列表", () => {
    render(<AnswerBlock text="答" streaming={false} />);
    expect(screen.queryByTestId("source-list")).toBeNull();
    expect(screen.getByTestId("answer-block")).toHaveTextContent("答");
  });
});
