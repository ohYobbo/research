import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AiInteraction } from "./ai-interaction";
import {
  ConversationMetaProvider,
  useConversationMeta,
} from "@/components/layout/conversation-meta-context";
import { createMockClient } from "@/lib/ai/mock-client";

/** 探针：把顶栏读到的分享 meta（决定分享/导出按钮是否出现）暴露成可断言的文本。 */
function MetaProbe() {
  const { meta } = useConversationMeta();
  return <div data-testid="meta-probe">{meta ? meta.id : "no-meta"}</div>;
}

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

// upsert 返回 {id, updatedAt, messages}（乐观锁改造后），messages 回显入参
const upsertConversation = vi.fn(async (...a: unknown[]) => ({
  id: "conv-1",
  updatedAt: "t1",
  messages: (a[0] as { messages: unknown[] }).messages,
}));
vi.mock("@/lib/history/conversations", () => ({
  upsertConversation: (...a: unknown[]) => upsertConversation(...a),
}));

const uploadDocument = vi.fn();
const deleteDocument = vi.fn().mockResolvedValue(undefined);
const bindDocument = vi.fn().mockResolvedValue(undefined);
const listDocuments = vi.fn().mockResolvedValue([]);
vi.mock("@/lib/documents/client", () => ({
  uploadDocument: (...a: unknown[]) => uploadDocument(...a),
  deleteDocument: (...a: unknown[]) => deleteDocument(...a),
  bindDocument: (...a: unknown[]) => bindDocument(...a),
  listDocuments: (...a: unknown[]) => listDocuments(...a),
}));

function renderPage(
  props: Partial<React.ComponentProps<typeof AiInteraction>> = {},
) {
  const client = createMockClient({ thinkingStepMs: 0, answerCharMs: 0 });
  return render(
    <ConversationMetaProvider>
      <AiInteraction client={client} {...props} />
    </ConversationMetaProvider>,
  );
}

beforeEach(() => {
  push.mockClear();
  upsertConversation.mockClear();
  uploadDocument.mockReset();
  deleteDocument.mockClear();
  bindDocument.mockClear();
  listDocuments.mockReset().mockResolvedValue([]);
});

describe("AiInteraction", () => {
  it("初始展示 Hero 标题与输入框", () => {
    renderPage();
    expect(screen.getByTestId("hero")).toBeInTheDocument();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it("提交后出现思考过程，最终折叠为胶囊并展示回答", async () => {
    renderPage();
    await userEvent.type(screen.getByRole("textbox"), "你好");
    await userEvent.click(screen.getByRole("button", { name: "提交" }));

    // 计时类断言：全量并发下事件循环拥挤，默认 1s 偶发不够（单跑必过），放宽到 5s
    await waitFor(
      () => expect(screen.getByTestId("answer-block")).toBeInTheDocument(),
      { timeout: 5000 },
    );
    await waitFor(
      () => expect(screen.getByTestId("thinking-chip")).toBeInTheDocument(),
      { timeout: 5000 },
    );
    await waitFor(
      () =>
        expect(
          screen.getByTestId("answer-block").textContent?.length,
        ).toBeGreaterThan(0),
      { timeout: 5000 },
    );
  });

  it("回答完成后保存会话：upsert 收到 user+assistant", async () => {
    renderPage();
    await userEvent.type(screen.getByRole("textbox"), "你好");
    await userEvent.click(screen.getByRole("button", { name: "提交" }));
    await waitFor(() => expect(upsertConversation).toHaveBeenCalled(), {
      timeout: 5000,
    });
    const arg = upsertConversation.mock.calls[0][0] as {
      conversationId: string | null;
      title: string;
      messages: { role: string; content: string }[];
    };
    expect(arg.conversationId).toBeNull();
    expect(arg.title).toBe("你好");
    expect(arg.messages[0]).toEqual({ role: "user", content: "你好" });
    expect(arg.messages[1].role).toBe("assistant");
  });

  it("新会话首答落库后登记分享 meta（顶栏分享/导出按钮据此出现，无需刷新）", async () => {
    render(
      <ConversationMetaProvider>
        <MetaProbe />
        <AiInteraction
          client={createMockClient({ thinkingStepMs: 0, answerCharMs: 0 })}
        />
      </ConversationMetaProvider>,
    );
    // 新会话空态：尚无 id、无可分享轮 → 无 meta（按钮不显示）
    expect(screen.getByTestId("meta-probe").textContent).toBe("no-meta");

    await userEvent.type(screen.getByRole("textbox"), "你好");
    await userEvent.click(screen.getByRole("button", { name: "提交" }));

    // 首答落库拿到真实 id 后 meta 出现（= upsert 返回的 conv-1），无需刷新页面
    await waitFor(
      () => expect(screen.getByTestId("meta-probe").textContent).toBe("conv-1"),
      { timeout: 5000 },
    );
  });

  it("提交后内容区回显提问", async () => {
    renderPage();
    await userEvent.type(screen.getByRole("textbox"), "这家公司财报怎么样");
    await userEvent.click(screen.getByRole("button", { name: "提交" }));
    const header = await screen.findByTestId("question-header");
    expect(header.textContent).toContain("这家公司财报怎么样");
  });

  it("输入框「+」上传：调 uploadDocument（带预生成会话 id）并显示就绪附件 chip", async () => {
    uploadDocument.mockResolvedValue({
      id: "d9",
      title: "报告.txt",
      status: "ready",
      chunkCount: 2,
    });
    renderPage();
    await userEvent.upload(
      screen.getByTestId("attach-file-input"),
      new File(["正文"], "报告.txt", { type: "text/plain" }),
    );
    await waitFor(() => expect(uploadDocument).toHaveBeenCalled(), {
      timeout: 5000,
    });
    // 会话级附件：上传带预生成 conversationId，绝不落入全局库
    const opts = uploadDocument.mock.calls[0][1] as { conversationId?: string };
    expect(typeof opts.conversationId).toBe("string");
    expect(await screen.findByText("报告.txt")).toBeInTheDocument();
  });

  it("上传后提交：附件从输入框移到问题气泡，输入框清空", async () => {
    uploadDocument.mockResolvedValue({
      id: "d9",
      title: "报告.txt",
      status: "ready",
      chunkCount: 2,
    });
    renderPage();
    await userEvent.upload(
      screen.getByTestId("attach-file-input"),
      new File(["x"], "报告.txt", { type: "text/plain" }),
    );
    // 发送前：输入框出现待发 chip（带「移除」按钮）
    expect(
      await screen.findByRole("button", { name: "移除 报告.txt" }),
    ).toBeInTheDocument();

    await userEvent.type(screen.getByRole("textbox"), "员工年假多少");
    await userEvent.click(screen.getByRole("button", { name: "提交" }));

    // 等本轮跑完（done → 保存），让流式 drain，避免悬挂 async 在测试结束后 setState
    await waitFor(() => expect(upsertConversation).toHaveBeenCalled(), {
      timeout: 5000,
    });
    // 发送后：附件落到问题气泡
    expect(screen.getByTestId("question-header").textContent).toContain(
      "报告.txt",
    );
    // 输入框待发 chip 已清空（「移除」按钮消失）
    expect(screen.queryByRole("button", { name: "移除 报告.txt" })).toBeNull();
  });

  it("seed 载入历史会话：直接显示最后答案与最后提问、无 Hero", () => {
    render(
      <ConversationMetaProvider>
        <AiInteraction
          client={createMockClient({ thinkingStepMs: 0, answerCharMs: 0 })}
          seed={{
            id: "c1",
            messages: [
              { role: "user", content: "旧问" },
              { role: "assistant", content: "旧答内容" },
            ],
          }}
        />
      </ConversationMetaProvider>,
    );
    expect(screen.getByTestId("answer-block")).toBeInTheDocument();
    expect(screen.getByTestId("answer-block").textContent).toContain("旧答内容");
    expect(screen.getByTestId("question-header").textContent).toContain("旧问");
    expect(screen.queryByTestId("hero")).not.toBeInTheDocument();
  });

  it("多轮 seed：默认显示最新轮，点上一轮回看前一轮的问答", async () => {
    render(
      <ConversationMetaProvider>
        <AiInteraction
          client={createMockClient({ thinkingStepMs: 0, answerCharMs: 0 })}
          seed={{
            id: "c1",
            messages: [
              { role: "user", content: "问一" },
              { role: "assistant", content: "答一" },
              { role: "user", content: "问二" },
              { role: "assistant", content: "答二" },
            ],
          }}
        />
      </ConversationMetaProvider>,
    );
    // 默认停在最新一轮
    expect(screen.getByTestId("question-header").textContent).toContain("问二");
    expect(screen.getByTestId("answer-block").textContent).toContain("答二");
    expect(screen.getByTestId("turn-indicator")).toHaveTextContent("2/2");

    // 点「上一轮」回看前一轮，只回显 问 + 答
    await userEvent.click(screen.getByRole("button", { name: "上一轮" }));
    expect(screen.getByTestId("question-header").textContent).toContain("问一");
    expect(screen.getByTestId("answer-block").textContent).toContain("答一");
    expect(screen.getByTestId("turn-indicator")).toHaveTextContent("1/2");
  });

  it("seed 末轮被停止：载入即回显「已停止生成」标记", () => {
    render(
      <ConversationMetaProvider>
        <AiInteraction
          client={createMockClient({ thinkingStepMs: 0, answerCharMs: 0 })}
          seed={{
            id: "c1",
            messages: [
              { role: "user", content: "问" },
              { role: "assistant", content: "半截答", stopped: true },
            ],
          }}
        />
      </ConversationMetaProvider>,
    );
    expect(screen.getByText("已停止生成")).toBeInTheDocument();
  });

  it("被停止的历史轮回看时显示标记，正常完成的最新轮不显示", async () => {
    render(
      <ConversationMetaProvider>
        <AiInteraction
          client={createMockClient({ thinkingStepMs: 0, answerCharMs: 0 })}
          seed={{
            id: "c1",
            messages: [
              { role: "user", content: "问一" },
              { role: "assistant", content: "半截答一", stopped: true },
              { role: "user", content: "问二" },
              { role: "assistant", content: "答二" },
            ],
          }}
        />
      </ConversationMetaProvider>,
    );
    // 最新轮正常完成：无标记
    expect(screen.queryByText("已停止生成")).toBeNull();
    // 回看被停止的第一轮：显示标记
    await userEvent.click(screen.getByRole("button", { name: "上一轮" }));
    expect(screen.getByText("已停止生成")).toBeInTheDocument();
  });

  describe("未登录访问者（anon）拦截主动调接口操作", () => {
    it("续问：跳登录，不调 upsert/不发请求", async () => {
      renderPage({
        anon: true,
        fork: true,
        seed: {
          id: "s1",
          messages: [
            { role: "user", content: "旧问" },
            { role: "assistant", content: "旧答" },
          ],
        },
      });
      await userEvent.type(screen.getByRole("textbox"), "我也想问");
      await userEvent.click(screen.getByRole("button", { name: "提交" }));
      expect(push).toHaveBeenCalledWith("/login");
      expect(upsertConversation).not.toHaveBeenCalled();
    });

    it("上传附件：跳登录，不调 uploadDocument", async () => {
      renderPage({ anon: true, fork: true });
      await userEvent.upload(
        screen.getByTestId("attach-file-input"),
        new File(["x"], "报告.txt", { type: "text/plain" }),
      );
      expect(push).toHaveBeenCalledWith("/login");
      expect(uploadDocument).not.toHaveBeenCalled();
    });
  });

  it("保存失败：弹 toast 提示本轮未持久化（不打断对话）", async () => {
    upsertConversation.mockRejectedValueOnce(new Error("db down"));
    const consoleErr = vi.spyOn(console, "error").mockImplementation(() => {});
    renderPage();
    await userEvent.type(screen.getByRole("textbox"), "你好");
    await userEvent.click(screen.getByRole("button", { name: "提交" }));
    // 全量并发跑时机器负载高，流式完成到落库失败的链路偏慢：放宽等待上限
    const alert = await screen.findByRole("alert", {}, { timeout: 5000 });
    expect(alert.textContent).toContain("保存失败");
    // 回答本身不受影响（不进 error 态）
    expect(screen.getByTestId("answer-block")).toBeInTheDocument();
    consoleErr.mockRestore();
  });

  describe("流式切换前收尾（onRegisterBeforeSwitch）", () => {
    /** 流式挂起的客户端：吐半截答案后等 abort（同 use-agent 测试的 abortableClient） */
    function hangingClient() {
      const client: import("@/lib/ai/types").AiClient = {
        async *streamChat(_m, _o, signal) {
          yield { type: "answer", delta: "半截答案" };
          await new Promise<void>((_, reject) => {
            signal?.addEventListener("abort", () =>
              reject(new DOMException("Aborted", "AbortError")),
            );
          });
          yield { type: "done" };
        },
      };
      return client;
    }

    it("流式期间登记 stop，调用后走 stopped 落库（半截答案带停止标记）", async () => {
      let registered: (() => void) | null = null;
      const onRegisterBeforeSwitch = vi.fn((fn: (() => void) | null) => {
        registered = fn;
      });
      renderPage({ client: hangingClient(), onRegisterBeforeSwitch });
      await userEvent.type(screen.getByRole("textbox"), "长问题");
      await userEvent.click(screen.getByRole("button", { name: "提交" }));

      // 流式中：登记了收尾函数
      await waitFor(() => expect(registered).toBeInstanceOf(Function), {
        timeout: 5000,
      });

      // 模拟 provider 在切换前调用收尾
      registered!();

      // 半截答案带 stopped 标记落库
      await waitFor(() => expect(upsertConversation).toHaveBeenCalled(), {
      timeout: 5000,
    });
      const arg = upsertConversation.mock.calls[0][0] as {
        messages: Array<{ role: string; content: string; stopped?: boolean }>;
      };
      const last = arg.messages[arg.messages.length - 1];
      expect(last.role).toBe("assistant");
      expect(last.content).toBe("半截答案");
      expect(last.stopped).toBe(true);
      // 流式结束：登记清空
      await waitFor(() =>
        expect(onRegisterBeforeSwitch).toHaveBeenLastCalledWith(null),
      );
    });

    it("非流式期间登记为 null", async () => {
      const onRegisterBeforeSwitch = vi.fn();
      renderPage({ onRegisterBeforeSwitch });
      expect(onRegisterBeforeSwitch).toHaveBeenLastCalledWith(null);
    });
  });
});
