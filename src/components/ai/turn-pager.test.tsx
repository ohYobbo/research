import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TurnPager } from "./turn-pager";

function renderPager(
  props: Partial<React.ComponentProps<typeof TurnPager>> = {},
) {
  return render(
    <TurnPager
      index={1}
      count={3}
      canPage
      onPrev={() => {}}
      onNext={() => {}}
      {...props}
    >
      <div>内容</div>
    </TurnPager>,
  );
}

describe("TurnPager", () => {
  it("多轮显示翻轮指示器（当前/总数）", () => {
    renderPager({ index: 1, count: 3 });
    expect(screen.getByTestId("turn-indicator")).toHaveTextContent("2/3");
  });

  it("单轮不显示指示器", () => {
    renderPager({ index: 0, count: 1 });
    expect(screen.queryByTestId("turn-indicator")).not.toBeInTheDocument();
  });

  it("点上一轮 / 下一轮触发回调", async () => {
    const onPrev = vi.fn();
    const onNext = vi.fn();
    renderPager({ index: 1, count: 3, onPrev, onNext });
    await userEvent.click(screen.getByRole("button", { name: "上一轮" }));
    await userEvent.click(screen.getByRole("button", { name: "下一轮" }));
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("首轮禁用上一轮、末轮禁用下一轮", () => {
    const { rerender } = renderPager({ index: 0, count: 3 });
    expect(screen.getByRole("button", { name: "上一轮" })).toBeDisabled();
    rerender(
      <TurnPager index={2} count={3} canPage onPrev={() => {}} onNext={() => {}}>
        <div>内容</div>
      </TurnPager>,
    );
    expect(screen.getByRole("button", { name: "下一轮" })).toBeDisabled();
  });

  it("锁定（canPage=false）时两端都禁用", () => {
    renderPager({ index: 1, count: 3, canPage: false });
    expect(screen.getByRole("button", { name: "上一轮" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "下一轮" })).toBeDisabled();
  });
});
