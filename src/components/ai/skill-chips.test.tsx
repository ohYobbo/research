/*
 * @Author: chen
 * @Date: 2026-05-28 11:39:25
 * @Description:
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SkillChips } from "./skill-chips";

describe("SkillChips", () => {
  it("空数组渲染为 null（无容器）", () => {
    const { container } = render(<SkillChips items={[]} />);
    expect(container.querySelector("[data-testid=\"skill-chips\"]")).toBeNull();
  });

  it("loading 项：role=status、aria-busy=true，无状态图标（靠 pulse 表达）", () => {
    render(<SkillChips items={[{ name: "foo", status: "loading" }]} />);
    const chip = screen.getByTestId("skill-chip-foo");
    expect(chip).toHaveAttribute("role", "status");
    expect(chip).toHaveAttribute("aria-busy", "true");
    expect(chip).toHaveTextContent("foo");
    // loading 不渲染 loaded/error 状态图标
    expect(chip.querySelector("[data-icon=\"loaded\"]")).toBeNull();
    expect(chip.querySelector("[data-icon=\"error\"]")).toBeNull();
    // 默认类型为 skill
    expect(chip.querySelector("[data-icon=\"skill\"]")).not.toBeNull();
  });

  it("loaded 项含状态图标 + aria-busy=false", () => {
    render(<SkillChips items={[{ name: "foo", status: "loaded" }]} />);
    const chip = screen.getByTestId("skill-chip-foo");
    expect(chip.querySelector("[data-icon=\"loaded\"]")).not.toBeNull();
    expect(chip).toHaveAttribute("aria-busy", "false");
  });

  it("error 项含警告图标 与 title=error 信息", () => {
    render(
      <SkillChips
        items={[{ name: "foo", status: "error", error: "load failed" }]}
      />,
    );
    const chip = screen.getByTestId("skill-chip-foo");
    expect(chip.querySelector("[data-icon=\"error\"]")).not.toBeNull();
    expect(chip).toHaveAttribute("title", "load failed");
  });

  it("skill 项默认 data-kind=skill 且含 skill 图标", () => {
    render(<SkillChips items={[{ name: "foo", status: "loaded" }]} />);
    const chip = screen.getByTestId("skill-chip-foo");
    expect(chip).toHaveAttribute("data-kind", "skill");
    expect(chip.querySelector("[data-icon=\"skill\"]")).not.toBeNull();
  });

  it("reference 项含 reference 图标、data-kind=reference、展示去掉 skill 前缀", () => {
    render(
      <SkillChips
        items={[
          {
            name: "research/references/fields.md",
            status: "loaded",
            kind: "reference",
          },
        ]}
      />,
    );
    const chip = screen.getByTestId("skill-chip-research/references/fields.md");
    expect(chip).toHaveAttribute("data-kind", "reference");
    expect(chip.querySelector("[data-icon=\"reference\"]")).not.toBeNull();
    expect(chip).toHaveTextContent("references/fields.md");
    // 前缀 skill 名不出现在可见文本里
    expect(chip).not.toHaveTextContent("research/references");
  });

  it("search 项含 search 图标、data-kind=search、长 query 截断且 title 存全文", () => {
    const longQuery = "最新的 DeepSeek V4 模型发布时间以及主要特性变化有哪些";
    render(
      <SkillChips
        items={[{ name: longQuery, status: "loaded", kind: "search" }]}
      />,
    );
    const chip = screen.getByTestId(`skill-chip-${longQuery}`);
    expect(chip).toHaveAttribute("data-kind", "search");
    expect(chip.querySelector("[data-icon=\"search\"]")).not.toBeNull();
    expect(chip).toHaveAttribute("title", longQuery);
    // 超长 query 截断显示省略号
    expect(chip).toHaveTextContent("…");
  });

  it("knowledge 项含文档图标、data-kind=knowledge、长 query 截断且 title 存全文", () => {
    const longQuery = "我的研究报告里关于用户增长的结论以及支撑数据有哪些细节";
    render(
      <SkillChips
        items={[{ name: longQuery, status: "loaded", kind: "knowledge" }]}
      />,
    );
    const chip = screen.getByTestId(`skill-chip-${longQuery}`);
    expect(chip).toHaveAttribute("data-kind", "knowledge");
    expect(chip.querySelector('[data-icon="knowledge"]')).not.toBeNull();
    expect(chip).toHaveAttribute("title", longQuery);
    expect(chip).toHaveTextContent("…");
  });

  it("多个 chip 顺序与传入顺序一致", () => {
    render(
      <SkillChips
        items={[
          { name: "a", status: "loaded" },
          { name: "b", status: "loading" },
          { name: "c", status: "error", error: "x" },
        ]}
      />,
    );
    const all = screen.getAllByTestId(/^skill-chip-/);
    expect(all.map((el) => el.getAttribute("data-testid"))).toEqual([
      "skill-chip-a",
      "skill-chip-b",
      "skill-chip-c",
    ]);
  });
});
