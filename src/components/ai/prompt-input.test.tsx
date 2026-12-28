import { describe, it, expect, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  ComposerInboxProvider,
  useComposerInbox,
} from "@/components/layout/composer-inbox-context";
import { PromptInput } from "./prompt-input";

describe("PromptInput", () => {
  it("空输入时提交按钮禁用", () => {
    render(<PromptInput onSubmit={() => {}} />);
    expect(screen.getByRole("button", { name: "提交" })).toBeDisabled();
  });

  it("输入后点击提交回传 trim 后的值", async () => {
    const onSubmit = vi.fn();
    render(<PromptInput onSubmit={onSubmit} />);
    await userEvent.type(screen.getByRole("textbox"), "  你好  ");
    await userEvent.click(screen.getByRole("button", { name: "提交" }));
    expect(onSubmit).toHaveBeenCalledWith("你好");
  });

  it("disabled 时输入框与按钮禁用", () => {
    render(<PromptInput onSubmit={() => {}} disabled />);
    expect(screen.getByRole("textbox")).toBeDisabled();
    expect(screen.getByRole("button", { name: "提交" })).toBeDisabled();
  });

  it("streaming 时提交按钮切换为停止按钮，点击调用 onStop", async () => {
    const onStop = vi.fn();
    render(
      <PromptInput onSubmit={() => {}} disabled streaming onStop={onStop} />,
    );
    expect(screen.queryByRole("button", { name: "提交" })).toBeNull();
    const stopBtn = screen.getByRole("button", { name: "停止" });
    expect(stopBtn).toBeEnabled();
    await userEvent.click(stopBtn);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("无 onAttach 时不渲染「+」附加按钮", () => {
    render(<PromptInput onSubmit={() => {}} />);
    expect(screen.queryByRole("button", { name: "添加内容" })).toBeNull();
  });

  it("提供 onAttach 时左侧渲染「+」附加按钮", () => {
    render(<PromptInput onSubmit={() => {}} onAttach={() => {}} />);
    expect(
      screen.getByRole("button", { name: "添加内容" }),
    ).toBeInTheDocument();
  });

  it("渲染附件 chips，点移除回传该附件 id", async () => {
    const onRemove = vi.fn();
    render(
      <PromptInput
        onSubmit={() => {}}
        onAttach={() => {}}
        attachments={[
          { id: "a1", name: "报告.txt", status: "ready" },
          { id: "a2", name: "传输中.md", status: "uploading" },
        ]}
        onRemoveAttachment={onRemove}
      />,
    );
    expect(screen.getByText("报告.txt")).toBeInTheDocument();
    expect(screen.getByText("传输中.md")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "移除 报告.txt" }));
    expect(onRemove).toHaveBeenCalledWith("a1");
  });

  it("就绪附件显示「存入文档库」入口，点击回传 id（上传中项不显示）", async () => {
    const onSave = vi.fn();
    render(
      <PromptInput
        onSubmit={() => {}}
        onAttach={() => {}}
        attachments={[
          { id: "a1", name: "就绪.txt", status: "ready" },
          { id: "a2", name: "上传中.md", status: "uploading" },
        ]}
        onSaveToLibrary={onSave}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "存入文档库 上传中.md" }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "存入文档库 就绪.txt" }),
    );
    expect(onSave).toHaveBeenCalledWith("a1");
  });

  it("组件已 memo（流式期间 props 引用稳定时不随每 token 重渲染）", () => {
    expect((PromptInput as unknown as { $$typeof: symbol }).$$typeof).toBe(
      Symbol.for("react.memo"),
    );
  });

  describe("外部投递（侧栏热榜抽屉 → 输入框）", () => {
    /** 拿到 provider 的 push，模拟抽屉那一侧的调用 */
    function renderWithInbox() {
      const handle: { push: (t: string) => void } = { push: () => {} };
      function Bridge() {
        const inbox = useComposerInbox();
        if (inbox) handle.push = inbox.push;
        return null;
      }
      render(
        <ComposerInboxProvider>
          <PromptInput onSubmit={() => {}} />
          <Bridge />
        </ComposerInboxProvider>,
      );
      return handle;
    }

    it("空输入框时直接填入投递的文字，且不自动发送", async () => {
      const handle = renderWithInbox();
      await act(async () => handle.push("帮我基于这个微博热点想几个选题：某话题"));

      expect(screen.getByRole("textbox")).toHaveValue(
        "帮我基于这个微博热点想几个选题：某话题",
      );
      // 只填不发：按钮变可点，但没有 onSubmit 被调用
      expect(screen.getByRole("button", { name: "提交" })).toBeEnabled();
    });

    it("已有未提交输入时**追加**而不是覆盖——绝不毁用户正在打的字", async () => {
      const handle = renderWithInbox();
      await userEvent.type(screen.getByRole("textbox"), "我自己写的半句话");
      await act(async () => handle.push("投进来的热点"));

      // 单行 input：分隔符必须是空格，换行会被浏览器吞掉粘成一坨
      expect(screen.getByRole("textbox")).toHaveValue(
        "我自己写的半句话 投进来的热点",
      );
    });

    it("投递空白串被忽略（不会往输入框塞空行）", async () => {
      const handle = renderWithInbox();
      await userEvent.type(screen.getByRole("textbox"), "原有内容");
      await act(async () => handle.push("   \n  "));

      expect(screen.getByRole("textbox")).toHaveValue("原有内容");
    });

    it("没有 Provider 时照常工作（分享页等受限外壳）", async () => {
      render(<PromptInput onSubmit={() => {}} />);
      await userEvent.type(screen.getByRole("textbox"), "照常输入");
      expect(screen.getByRole("textbox")).toHaveValue("照常输入");
    });
  });
});
