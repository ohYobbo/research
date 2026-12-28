import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Sidebar } from "./sidebar";

describe("Sidebar", () => {
  it("展示品牌名 AiHead、新聊天按钮，并渲染注入的历史区", () => {
    render(
      <Sidebar onNewChat={() => {}}>
        <div>历史插槽</div>
      </Sidebar>,
    );
    expect(screen.getByAltText("AiHead")).toBeInTheDocument();
    expect(screen.getByText("AiHead")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "新聊天" }),
    ).toBeInTheDocument();
    expect(screen.getByText("历史插槽")).toBeInTheDocument();
  });

  it("点击新聊天触发回调", async () => {
    const onNewChat = vi.fn();
    render(<Sidebar onNewChat={onNewChat} />);
    await userEvent.click(screen.getByRole("button", { name: "新聊天" }));
    expect(onNewChat).toHaveBeenCalledTimes(1);
  });

  it("点击收起按钮触发回调", async () => {
    const onToggle = vi.fn();
    render(<Sidebar onNewChat={() => {}} onToggleCollapse={onToggle} />);
    await userEvent.click(screen.getByRole("button", { name: "收起侧边栏" }));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("桌面端收起态：侧边栏宽度归零（md:w-0）", () => {
    render(
      <Sidebar onNewChat={() => {}} collapsed onToggleCollapse={() => {}}>
        <div>x</div>
      </Sidebar>,
    );
    expect(screen.getByRole("complementary").className).toContain("md:w-0");
  });

  it("移动端抽屉：mobileOpen 控制左右滑入/滑出", () => {
    const { rerender } = render(
      <Sidebar onNewChat={() => {}} mobileOpen={false}>
        <div>x</div>
      </Sidebar>,
    );
    // 关闭态：滑出屏幕左侧
    expect(screen.getByRole("complementary").className).toContain(
      "max-md:-translate-x-full",
    );
    // 展开态：滑入
    rerender(
      <Sidebar onNewChat={() => {}} mobileOpen>
        <div>x</div>
      </Sidebar>,
    );
    expect(screen.getByRole("complementary").className).toContain(
      "max-md:translate-x-0",
    );
  });
});
