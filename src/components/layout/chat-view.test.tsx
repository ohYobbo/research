import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatView } from "./chat-view";
import { HistoryProvider } from "./history-context";
import { ConversationMetaProvider } from "./conversation-meta-context";
import { ActiveConversationProvider } from "./active-conversation-context";
import { createMockClient } from "@/lib/ai/mock-client";

// nav.pathname 模拟 usePathname：会话切换 provider 以 URL 为真相源，按 renderChat 的入参设置。
const { push, nav } = vi.hoisted(() => ({
  push: vi.fn(),
  nav: { pathname: "/" },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => nav.pathname,
}));

// upsert 返回 {id, updatedAt, messages}（乐观锁改造后），messages 回显入参
const upsertConversation = vi.fn(async (...a: unknown[]) => ({
  id: "conv-9",
  updatedAt: "t1",
  messages: (a[0] as { messages: unknown[] }).messages,
}));
const getConversation = vi.fn().mockResolvedValue(null);
vi.mock("@/lib/history/conversations", () => ({
  upsertConversation: (...a: unknown[]) => upsertConversation(...a),
  getConversation: (...a: unknown[]) => getConversation(...a),
}));

function renderChat(props: Partial<React.ComponentProps<typeof ChatView>> = {}) {
  // 自有会话载入时路径应为 /c/{id}，新会话 / 分享视图为 /（provider 据此对齐视图，不误触发重置）
  nav.pathname = props.conversationId ? `/c/${props.conversationId}` : "/";
  const client = createMockClient({ thinkingStepMs: 0, answerCharMs: 0 });
  return render(
    <HistoryProvider>
      <ConversationMetaProvider>
        <ActiveConversationProvider>
          <ChatView client={client} {...props} />
        </ActiveConversationProvider>
      </ConversationMetaProvider>
    </HistoryProvider>,
  );
}

const seed = {
  id: "c1",
  messages: [
    { role: "user" as const, content: "旧问" },
    { role: "assistant" as const, content: "旧答内容" },
  ],
};

beforeEach(() => {
  push.mockClear();
  upsertConversation.mockClear();
  getConversation.mockClear();
  nav.pathname = "/";
  window.history.replaceState(null, "", "/");
});

describe("ChatView", () => {
  it("新会话渲染 Hero", () => {
    renderChat();
    expect(screen.getByTestId("hero")).toBeInTheDocument();
  });

  it("initialSeed 载入：显示最后答案、无 Hero", () => {
    renderChat({ conversationId: "c1", initialSeed: seed });
    expect(screen.getByTestId("answer-block").textContent).toContain("旧答内容");
    expect(screen.queryByTestId("hero")).not.toBeInTheDocument();
  });

  it("新会话首存后把 URL 升级为 /c/{id}（replaceState，不导航）", async () => {
    const replaceState = vi.spyOn(window.history, "replaceState");
    renderChat();
    await userEvent.type(screen.getByRole("textbox"), "你好");
    await userEvent.click(screen.getByRole("button", { name: "提交" }));
    // 计时类断言：全量并发下事件循环拥挤，默认 1s 偶发不够（单跑必过），放宽到 5s
    await waitFor(() => expect(upsertConversation).toHaveBeenCalled(), {
      timeout: 5000,
    });
    await waitFor(
      () => expect(replaceState).toHaveBeenCalledWith(null, "", "/c/conv-9"),
      { timeout: 5000 },
    );
    replaceState.mockRestore();
  });

  it("已有会话续问不改写 URL", async () => {
    const replaceState = vi.spyOn(window.history, "replaceState");
    renderChat({ conversationId: "c1", initialSeed: seed });
    await userEvent.type(screen.getByRole("textbox"), "继续");
    await userEvent.click(screen.getByRole("button", { name: "提交" }));
    await waitFor(() => expect(upsertConversation).toHaveBeenCalled(), {
      timeout: 5000,
    });
    expect(replaceState).not.toHaveBeenCalled();
    replaceState.mockRestore();
  });

  describe("fork 模式（分享视图续问）", () => {
    it("显示分享提示条", () => {
      renderChat({ initialSeed: seed, fork: true });
      expect(
        screen.getByText(/继续提问会基于它生成你自己的会话/),
      ).toBeInTheDocument();
    });

    it("续问以 insert 复制成自己的会话（conversationId 传 null）并升级 URL", async () => {
      const replaceState = vi.spyOn(window.history, "replaceState");
      renderChat({ initialSeed: seed, fork: true });
      await userEvent.type(screen.getByRole("textbox"), "我也想问");
      await userEvent.click(screen.getByRole("button", { name: "提交" }));
      await waitFor(() => expect(upsertConversation).toHaveBeenCalled(), {
        timeout: 5000,
      });
      // fork：不更新原会话，而是 insert 新会话（conversationId 为 null）
      const arg = upsertConversation.mock.calls[0][0] as {
        conversationId: string | null;
      };
      expect(arg.conversationId).toBeNull();
      await waitFor(
        () => expect(replaceState).toHaveBeenCalledWith(null, "", "/c/conv-9"),
        { timeout: 5000 },
      );
      replaceState.mockRestore();
    });

    it("anon：续问跳登录，不复制会话", async () => {
      renderChat({ initialSeed: seed, fork: true, anon: true });
      expect(
        screen.getByText(/登录后可基于它继续对话/),
      ).toBeInTheDocument();
      await userEvent.type(screen.getByRole("textbox"), "我也想问");
      await userEvent.click(screen.getByRole("button", { name: "提交" }));
      expect(push).toHaveBeenCalledWith("/login");
      expect(upsertConversation).not.toHaveBeenCalled();
    });
  });
});
