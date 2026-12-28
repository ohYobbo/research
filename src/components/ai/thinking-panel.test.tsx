import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ThinkingPanel } from "./thinking-panel";

describe("ThinkingPanel", () => {
  it("展开态显示思考文本", () => {
    render(
      <ThinkingPanel
        text="正在思考……"
        collapsed={false}
        elapsedMs={1200}
        onToggle={() => {}}
      />,
    );
    expect(screen.getByTestId("thinking-body")).toHaveTextContent("正在思考……");
  });

  it("展开态 body 以 Markdown 渲染（加粗成 strong）", () => {
    render(
      <ThinkingPanel
        text="这是**重点**内容"
        collapsed={false}
        elapsedMs={0}
        onToggle={() => {}}
      />,
    );
    const strong = screen.getByText("重点");
    expect(strong.getAttribute("data-streamdown")).toBe("strong");
  });

  it("展开态点击头部触发 onToggle（可再次折叠）", async () => {
    const onToggle = vi.fn();
    render(
      <ThinkingPanel
        text="内容"
        collapsed={false}
        elapsedMs={1000}
        onToggle={onToggle}
      />,
    );
    await userEvent.click(screen.getByTestId("thinking-toggle"));
    expect(onToggle).toHaveBeenCalled();
  });

  it("streaming 态「正在思考」文案带扫光", () => {
    render(
      <ThinkingPanel
        text="x"
        collapsed
        elapsedMs={0}
        streaming
        onToggle={() => {}}
      />,
    );
    const label = screen.getByText("正在思考");
    expect(label.className).toContain("shiny-text");
  });

  it("streaming 态渲染流光描边层（折叠态同样有动效）", () => {
    render(
      <ThinkingPanel
        text="x"
        collapsed
        elapsedMs={0}
        streaming
        onToggle={() => {}}
      />,
    );
    expect(screen.getByTestId("thinking-glow")).toBeInTheDocument();
  });

  it("非 streaming 态不渲染流光描边层", () => {
    render(
      <ThinkingPanel text="x" collapsed elapsedMs={0} onToggle={() => {}} />,
    );
    expect(screen.queryByTestId("thinking-glow")).toBeNull();
  });

  it("折叠态显示已思考秒数胶囊", () => {
    render(
      <ThinkingPanel
        text="x"
        collapsed
        elapsedMs={2500}
        onToggle={() => {}}
      />,
    );
    expect(screen.getByTestId("thinking-chip")).toHaveTextContent("已思考 2.5s");
  });

  it("展开态在 body 顶部渲染 SkillChips", () => {
    render(
      <ThinkingPanel
        text="思考"
        collapsed={false}
        elapsedMs={0}
        skills={[{ name: "foo", status: "loaded" }]}
        onToggle={() => {}}
      />,
    );
    expect(screen.getByTestId("skill-chip-foo")).toBeInTheDocument();
  });

  it("折叠态 header 在有 skill 时显示「· 用了 N 个技能」", () => {
    render(
      <ThinkingPanel
        text="x"
        collapsed
        elapsedMs={1500}
        skills={[
          { name: "a", status: "loaded" },
          { name: "b", status: "loaded" },
        ]}
        onToggle={() => {}}
      />,
    );
    expect(screen.getByTestId("thinking-chip")).toHaveTextContent("已思考 1.5s");
    expect(screen.getByTestId("thinking-chip")).toHaveTextContent("用了 2 个技能");
  });

  it("计数纳入联网搜索（search 计入、reference 不计入）", () => {
    render(
      <ThinkingPanel
        text="x"
        collapsed
        elapsedMs={1000}
        skills={[
          { name: "foo", status: "loaded" },
          { name: "最新天气", status: "loaded", kind: "search" },
          { name: "foo/references/a.md", status: "loaded", kind: "reference" },
        ]}
        onToggle={() => {}}
      />,
    );
    // skill 1 + search 1 = 2；reference 不计入
    expect(screen.getByTestId("thinking-chip")).toHaveTextContent(
      "用了 2 个技能",
    );
  });

  it("文档库检索（knowledge）单独合并计 1（search 1 + knowledge 1 + 技能 1 = 3）", () => {
    render(
      <ThinkingPanel
        text="x"
        collapsed
        elapsedMs={1000}
        skills={[
          { name: "foo", status: "loaded" },
          { name: "联网A", status: "loaded", kind: "search" },
          { name: "文档A", status: "loaded", kind: "knowledge" },
          { name: "文档B", status: "loaded", kind: "knowledge" },
        ]}
        onToggle={() => {}}
      />,
    );
    // 技能 1 + 联网合并 1 + 文档库合并 1 = 3
    expect(screen.getByTestId("thinking-chip")).toHaveTextContent(
      "用了 3 个技能",
    );
  });

  it("多次联网搜索合并计 1（真实技能 1 + 多次 search → 用了 2 个技能）", () => {
    render(
      <ThinkingPanel
        text="x"
        collapsed
        elapsedMs={1000}
        skills={[
          { name: "foo", status: "loaded" },
          { name: "查询A", status: "loaded", kind: "search" },
          { name: "查询B", status: "loaded", kind: "search" },
        ]}
        onToggle={() => {}}
      />,
    );
    // 真实技能 1 + 联网搜索（无论几次）合并 1 = 2
    expect(screen.getByTestId("thinking-chip")).toHaveTextContent(
      "用了 2 个技能",
    );
  });

  it("纯多次联网搜索只计 1 个技能", () => {
    render(
      <ThinkingPanel
        text="x"
        collapsed
        elapsedMs={1000}
        skills={[
          { name: "查询A", status: "loaded", kind: "search" },
          { name: "查询B", status: "loaded", kind: "search" },
          { name: "查询C", status: "loaded", kind: "search" },
        ]}
        onToggle={() => {}}
      />,
    );
    expect(screen.getByTestId("thinking-chip")).toHaveTextContent(
      "用了 1 个技能",
    );
  });

  it("无 skill 时折叠 header 不带技能计数", () => {
    render(
      <ThinkingPanel
        text="x"
        collapsed
        elapsedMs={1000}
        onToggle={() => {}}
      />,
    );
    expect(screen.getByTestId("thinking-chip").textContent).not.toMatch(
      /技能/,
    );
  });

  it("点击胶囊触发 onToggle", async () => {
    const onToggle = vi.fn();
    render(
      <ThinkingPanel text="x" collapsed elapsedMs={1000} onToggle={onToggle} />,
    );
    await userEvent.click(screen.getByTestId("thinking-chip"));
    expect(onToggle).toHaveBeenCalled();
  });

  it("组件已 memo（流式期间 props 引用稳定时不随每 token 重渲染）", () => {
    expect((ThinkingPanel as unknown as { $$typeof: symbol }).$$typeof).toBe(
      Symbol.for("react.memo"),
    );
  });
});
