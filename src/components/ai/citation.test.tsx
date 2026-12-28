import { describe, it, expect } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { makeCitationComponent } from "./citation";
import type { SourceRef } from "@/lib/ai/types";

function renderCitation(byIndex: Map<number, SourceRef>, n: number) {
  const C = makeCitationComponent(byIndex);
  return render(<C>{String(n)}</C>);
}

describe("makeCitationComponent", () => {
  it("web 来源：渲染为链接，新标签打开 url，同 CITE_CLASS 外观", () => {
    renderCitation(
      new Map([[1, { index: 1, kind: "web", title: "X", url: "https://example.com/a" }]]),
      1,
    );
    const a = screen.getByTestId("citation-1");
    expect(a.tagName).toBe("A");
    expect(a).toHaveAttribute("href", "https://example.com/a");
    expect(a).toHaveAttribute("target", "_blank");
    expect(a.className).toContain("border-hairline");
  });

  it("doc 来源：渲染为按钮（同 CITE_CLASS），与 web 一致的外观", () => {
    renderCitation(
      new Map([
        [
          1,
          {
            index: 1,
            kind: "doc",
            title: "员工手册.txt",
            docId: "d1",
            section: "年假",
            content: "员工年假为 3 天",
          },
        ],
      ]),
      1,
    );
    const btn = screen.getByTestId("citation-1");
    expect(btn.tagName).toBe("BUTTON");
    expect(btn).toHaveTextContent("员工手册.txt");
    // 与 web 同一外观（共用 CITE_CLASS）
    expect(btn.className).toContain("border-hairline");
  });

  it("doc 来源：点击弹出弹窗，显示片段内容与标题/章节", async () => {
    renderCitation(
      new Map([
        [
          1,
          {
            index: 1,
            kind: "doc",
            title: "员工手册.txt",
            docId: "d1",
            section: "年假",
            content: "员工年假为 3 天",
          },
        ],
      ]),
      1,
    );
    // 初始无弹窗
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(screen.getByTestId("citation-1"));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent("员工年假为 3 天");
    expect(dialog).toHaveTextContent("年假"); // 章节
    // 关闭（等退场动画结束后从 DOM 移除）
    await userEvent.click(screen.getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
