import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StreamingMarkdown } from "./streaming-markdown";

describe("StreamingMarkdown", () => {
  it("渲染加粗（data-streamdown=strong 标记）", () => {
    render(<StreamingMarkdown text="这是**重点**内容" streaming={false} />);
    const strong = screen.getByText("重点");
    // streamdown 将 strong 渲染为带 data-streamdown="strong" 的 span（Tailwind 样式驱动）
    expect(strong.getAttribute("data-streamdown")).toBe("strong");
  });

  it("渲染围栏代码块", () => {
    render(
      <StreamingMarkdown text={"```js\nconst a = 1;\n```"} streaming={false} />,
    );
    expect(screen.getByText(/const/).closest("code")).toBeTruthy();
  });

  it("渲染行内 $...$ 公式为 KaTeX（开启 singleDollarTextMath）", () => {
    const { container } = render(
      <StreamingMarkdown text={"行内公式 $E=mc^2$ 结束"} streaming={false} />,
    );
    // 单美元行内公式应被 KaTeX 渲染，且不再以源码 $E=mc^2$ 暴露
    expect(container.querySelector(".katex")).not.toBeNull();
    expect(container.textContent).not.toContain("$E=mc^2$");
  });

  it("原始 HTML 被净化，不出现可执行脚本且脚本未执行", () => {
    const g = globalThis as Record<string, unknown>;
    delete g.x;
    const { container } = render(
      <StreamingMarkdown text={"<script>window.x=1</script>安全"} streaming={false} />,
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container).toHaveTextContent("安全");
    expect(g.x).toBeUndefined();
  });

  const citeSources = [
    { index: 1, title: "深度报道 A", url: "https://www.alpha.com/post" },
    { index: 2, title: "B", url: "https://beta.org/x" },
  ];

  it("正文 [n] 渲染为网站来源标签，直接跳来源 url（新标签）", () => {
    render(<StreamingMarkdown text="结论[1]。" streaming={false} sources={citeSources} />);
    const cite = screen.getByTestId("citation-1");
    expect(cite.tagName).toBe("A");
    expect(cite).toHaveAttribute("href", "https://www.alpha.com/post");
    expect(cite).toHaveAttribute("target", "_blank");
    expect(cite).toHaveAttribute("rel", expect.stringContaining("noopener"));
    // 标签展示网站域名（去 www.），不是裸序号
    expect(cite).toHaveTextContent("alpha.com");
    expect(cite).not.toHaveTextContent("1");
  });

  it("连续 [1][2] 各渲染为对应网站标签", () => {
    render(<StreamingMarkdown text="见[1][2]" streaming={false} sources={citeSources} />);
    expect(screen.getByTestId("citation-1")).toHaveAttribute(
      "href",
      "https://www.alpha.com/post",
    );
    const c2 = screen.getByTestId("citation-2");
    expect(c2).toHaveAttribute("href", "https://beta.org/x");
    expect(c2).toHaveTextContent("beta.org");
  });

  it("未知编号 [9] 不转换，保留纯文本", () => {
    render(<StreamingMarkdown text="无此来源[9]" streaming={false} sources={citeSources} />);
    expect(screen.queryByTestId("citation-9")).toBeNull();
    expect(screen.getByTestId("streaming-markdown")).toHaveTextContent("[9]");
  });

  it("代码块内的 [1] 不被转换（避免误伤 arr[1] 这类代码）", () => {
    render(<StreamingMarkdown text={"`arr[1]`"} streaming={false} sources={citeSources} />);
    expect(screen.queryByTestId("citation-1")).toBeNull();
  });

  it("无 sources 时 [1] 原样保留", () => {
    render(<StreamingMarkdown text="x[1]" streaming={false} />);
    expect(screen.queryByTestId("citation-1")).toBeNull();
    expect(screen.getByTestId("streaming-markdown")).toHaveTextContent("x[1]");
  });
});
