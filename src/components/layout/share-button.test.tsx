import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ShareButton } from "./share-button";

const createSharedTurn = vi.fn().mockResolvedValue("s1");
const listSharedTurns = vi.fn().mockResolvedValue([]);
const deleteSharedTurn = vi.fn().mockResolvedValue(undefined);
vi.mock("@/lib/history/shares", () => ({
  createSharedTurn: (...a: unknown[]) => createSharedTurn(...a),
  listSharedTurns: (...a: unknown[]) => listSharedTurns(...a),
  deleteSharedTurn: (...a: unknown[]) => deleteSharedTurn(...a),
}));

const writeText = vi.fn().mockResolvedValue(undefined);

const turn = {
  question: "问题",
  answer: "答案",
  sources: [{ index: 1, title: "S", url: "https://x" }],
};

beforeEach(() => {
  createSharedTurn.mockClear().mockResolvedValue("s1");
  listSharedTurns.mockClear().mockResolvedValue([]);
  deleteSharedTurn.mockClear().mockResolvedValue(undefined);
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});

describe("ShareButton", () => {
  it("生成并复制：createSharedTurn 收到该轮 [user,assistant]，复制 /share/{id} 并展示链接", async () => {
    render(<ShareButton turn={turn} />);
    await userEvent.click(screen.getByRole("button", { name: "分享" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "生成并复制链接" }),
    );
    await waitFor(() => expect(createSharedTurn).toHaveBeenCalled());

    const arg = createSharedTurn.mock.calls[0]![0] as {
      title: string;
      messages: { role: string; content: string }[];
    };
    expect(arg.messages[0]).toMatchObject({ role: "user", content: "问题" });
    expect(arg.messages[1]).toMatchObject({ role: "assistant", content: "答案" });
    expect(writeText).toHaveBeenCalled();
    expect(writeText.mock.calls[0]![0] as string).toContain("/share/s1");
    await waitFor(() =>
      expect(screen.getByText(/\/share\/s1$/)).toBeInTheDocument(),
    );
  });

  it("重新打开会重置为未生成态（每次生成对应当前轮）", async () => {
    render(<ShareButton turn={turn} />);
    await userEvent.click(screen.getByRole("button", { name: "分享" }));
    await userEvent.click(
      screen.getByRole("button", { name: "生成并复制链接" }),
    );
    await waitFor(() =>
      expect(screen.getByText(/\/share\/s1$/)).toBeInTheDocument(),
    );
    await userEvent.click(screen.getByRole("button", { name: "完成" }));

    await userEvent.click(screen.getByRole("button", { name: "分享" }));
    expect(
      screen.getByRole("button", { name: "生成并复制链接" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\/share\/s1$/)).toBeNull();
  });

  describe("管理我的分享", () => {
    const shares = [
      { id: "s1", title: "第一条分享", createdAt: "2026-07-01T00:00:00Z" },
      { id: "s2", title: "第二条分享", createdAt: "2026-07-02T00:00:00Z" },
    ];

    async function openManage() {
      render(<ShareButton turn={turn} />);
      await userEvent.click(screen.getByRole("button", { name: "分享" }));
      await userEvent.click(
        screen.getByRole("button", { name: "管理我的分享" }),
      );
    }

    it("进入管理视图列出本人分享；空列表显示占位", async () => {
      await openManage();
      await waitFor(() => expect(listSharedTurns).toHaveBeenCalled());
      expect(
        await screen.findByText("还没有分享过内容"),
      ).toBeInTheDocument();
      // 返回分享视图
      await userEvent.click(screen.getByRole("button", { name: "返回分享" }));
      expect(
        screen.getByRole("button", { name: "生成并复制链接" }),
      ).toBeInTheDocument();
    });

    it("两步撤销：点撤销出现确认，确认后调 deleteSharedTurn 并移除该行", async () => {
      listSharedTurns.mockResolvedValue(shares);
      await openManage();
      expect(await screen.findByText("第一条分享")).toBeInTheDocument();
      expect(screen.getByText("第二条分享")).toBeInTheDocument();

      await userEvent.click(
        screen.getByRole("button", { name: "撤销分享 第一条分享" }),
      );
      // 第一步不删
      expect(deleteSharedTurn).not.toHaveBeenCalled();
      await userEvent.click(
        screen.getByRole("button", { name: "确认撤销" }),
      );

      await waitFor(() => expect(deleteSharedTurn).toHaveBeenCalledWith("s1"));
      await waitFor(() =>
        expect(screen.queryByText("第一条分享")).not.toBeInTheDocument(),
      );
      expect(screen.getByText("第二条分享")).toBeInTheDocument();
    });

    it("确认态点取消不删除", async () => {
      listSharedTurns.mockResolvedValue(shares);
      await openManage();
      await userEvent.click(
        await screen.findByRole("button", { name: "撤销分享 第二条分享" }),
      );
      const dialog = screen.getByRole("dialog");
      await userEvent.click(within(dialog).getByRole("button", { name: "取消" }));
      expect(deleteSharedTurn).not.toHaveBeenCalled();
      expect(screen.getByText("第二条分享")).toBeInTheDocument();
    });

    it("行内复制链接：写入 /share/{id}", async () => {
      listSharedTurns.mockResolvedValue(shares);
      await openManage();
      await userEvent.click(
        await screen.findByRole("button", { name: "复制链接 第二条分享" }),
      );
      expect(writeText).toHaveBeenCalled();
      expect(writeText.mock.calls[0]![0] as string).toContain("/share/s2");
    });
  });
});
