import { describe, it, expect } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useAgent } from "./use-agent";
import type { AiClient, AiEvent, ChatMessage } from "./types";

function recordingClient() {
  const calls: ChatMessage[][] = [];
  const client: AiClient = {
    async *streamChat(messages) {
      calls.push(messages.map((m) => ({ ...m })));
      yield { type: "thinking", delta: "思考" };
      yield { type: "answer", delta: "答案" };
      yield { type: "done" };
    },
  };
  return { client, calls };
}

// 按给定事件序列回放的客户端：用于 answer_retract 等协议时序用例
function scriptedClient(events: AiEvent[]) {
  const calls: ChatMessage[][] = [];
  const client: AiClient = {
    async *streamChat(messages) {
      calls.push(messages.map((m) => ({ ...m })));
      for (const ev of events) yield ev;
    },
  };
  return { client, calls };
}

// 模拟真实 fetch：先给一段增量，随后挂起，直到 signal 被 abort 时抛 AbortError。
// firstEvent 决定停止发生在 answering（answer）还是 thinking（thinking）阶段。
function abortableClient(
  firstEvent:
    | { type: "answer"; delta: string }
    | { type: "thinking"; delta: string } = {
    type: "answer",
    delta: "部分答案",
  },
) {
  const calls: ChatMessage[][] = [];
  const client: AiClient = {
    async *streamChat(messages, _opts, signal) {
      calls.push(messages.map((m) => ({ ...m })));
      yield firstEvent;
      await new Promise<void>((_, reject) => {
        signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      });
      yield { type: "done" };
    },
  };
  return { client, calls };
}

describe("useAgent", () => {
  it("初始 idle、空文本", () => {
    const { client } = recordingClient();
    const { result } = renderHook(() => useAgent(client));
    expect(result.current.status).toBe("idle");
    expect(result.current.answer).toBe("");
  });

  it("send 后流转到 done，累加思考与回答", async () => {
    const { client } = recordingClient();
    const { result } = renderHook(() => useAgent(client));
    await act(async () => { await result.current.send("你好"); });
    await waitFor(() => expect(result.current.status).toBe("done"));
    expect(result.current.thinking).toContain("思考");
    expect(result.current.answer).toBe("答案");
  });

  it("answer_retract 丢弃工具轮草稿：终稿只含末轮正文，草稿不入库", async () => {
    const { client, calls } = scriptedClient([
      { type: "answer", delta: "我先搜索一下" },
      { type: "answer_retract" },
      { type: "answer", delta: "终稿" },
      { type: "done" },
    ]);
    const { result } = renderHook(() => useAgent(client));
    await act(async () => { await result.current.send("Q1"); });
    await waitFor(() => expect(result.current.status).toBe("done"));
    expect(result.current.answer).toBe("终稿");
    // 二轮携带的 assistant 历史只含终稿——被撤回的草稿不入库
    await act(async () => { await result.current.send("Q2"); });
    await waitFor(() => expect(calls.length).toBe(2));
    expect(calls[1]).toEqual([
      { role: "user", content: "Q1" },
      { role: "assistant", content: "终稿" },
      { role: "user", content: "Q2" },
    ]);
  });

  it("answer_retract 后回到 thinking，已流出的草稿从屏幕清空", async () => {
    const calls: ChatMessage[][] = [];
    const client: AiClient = {
      async *streamChat(messages, _opts, signal) {
        calls.push(messages.map((m) => ({ ...m })));
        yield { type: "answer", delta: "让我再搜索一下" };
        yield { type: "answer_retract" };
        yield { type: "thinking", delta: "撤回后继续思考" };
        // 挂起模拟工具执行中，直到 stop 触发 abort
        await new Promise<void>((_, reject) => {
          signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        });
      },
    };
    const { result } = renderHook(() => useAgent(client));
    let sendP: Promise<void> = Promise.resolve();
    act(() => { sendP = result.current.send("Q"); });
    await waitFor(() =>
      expect(result.current.thinking).toContain("撤回后继续思考"),
    );
    expect(result.current.status).toBe("thinking");
    expect(result.current.answer).toBe("");
    await act(async () => {
      result.current.stop();
      await sendP;
    });
  });

  it("兜底：retract 后模型不再输出，done 时还原草稿避免留白", async () => {
    const { client } = scriptedClient([
      { type: "answer", delta: "其实这就是终稿" },
      { type: "answer_retract" },
      { type: "done" },
    ]);
    const { result } = renderHook(() => useAgent(client));
    await act(async () => { await result.current.send("Q"); });
    await waitFor(() => expect(result.current.status).toBe("done"));
    expect(result.current.answer).toBe("其实这就是终稿");
  });

  it("question：初始空，send 后回显当前提问，reset 清空", async () => {
    const { client } = recordingClient();
    const { result } = renderHook(() => useAgent(client));
    expect(result.current.question).toBe("");
    await act(async () => { await result.current.send("  今天几号  "); });
    expect(result.current.question).toBe("今天几号");
    act(() => result.current.reset());
    expect(result.current.question).toBe("");
  });

  it("二轮 send 携带上一轮 user 与 assistant 历史", async () => {
    const { client, calls } = recordingClient();
    const { result } = renderHook(() => useAgent(client));
    await act(async () => { await result.current.send("Q1"); });
    await waitFor(() => expect(result.current.status).toBe("done"));
    await act(async () => { await result.current.send("Q2"); });
    await waitFor(() => expect(calls.length).toBe(2));
    expect(calls[1]).toEqual([
      { role: "user", content: "Q1" },
      { role: "assistant", content: "答案" },
      { role: "user", content: "Q2" },
    ]);
  });

  it("reset 清空记忆，下一轮不带历史", async () => {
    const { client, calls } = recordingClient();
    const { result } = renderHook(() => useAgent(client));
    await act(async () => { await result.current.send("Q1"); });
    await waitFor(() => expect(result.current.status).toBe("done"));
    act(() => result.current.reset());
    expect(result.current.status).toBe("idle");
    await act(async () => { await result.current.send("Q2"); });
    await waitFor(() => expect(calls.length).toBe(2));
    expect(calls[1]).toEqual([{ role: "user", content: "Q2" }]);
  });

  it("getPendingAttachments 提供时，本轮 user 消息带 attachments", async () => {
    const { client, calls } = recordingClient();
    const { result } = renderHook(() =>
      useAgent(client, {
        getPendingAttachments: () => [{ id: "d1", name: "手册.txt" }],
      }),
    );
    await act(async () => {
      await result.current.send("Q1");
    });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0][0]).toEqual({
      role: "user",
      content: "Q1",
      attachments: [{ id: "d1", name: "手册.txt" }],
    });
  });

  it("error 事件 → error 态", async () => {
    const client: AiClient = {
      async *streamChat() {
        yield { type: "error", message: "boom" };
      },
    };
    const { result } = renderHook(() => useAgent(client));
    await act(async () => { await result.current.send("x"); });
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toBe("boom");
  });

  it("运行中再次 send 被忽略（单飞保护）", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const calls: ChatMessage[][] = [];
    const client: AiClient = {
      async *streamChat(messages) {
        calls.push(messages.map((m) => ({ ...m })));
        await gate;
        yield { type: "done" };
      },
    };
    const { result } = renderHook(() => useAgent(client));
    let p1!: Promise<void>;
    act(() => { p1 = result.current.send("Q1"); });
    await waitFor(() => expect(result.current.status).toBe("thinking"));
    await act(async () => { await result.current.send("Q2"); });
    expect(calls.length).toBe(1);
    release();
    await act(async () => { await p1; });
  });

  it("skill 事件累加到 skills 状态，loaded 更新同名条目", async () => {
    const client: AiClient = {
      async *streamChat() {
        yield { type: "skill", name: "foo", status: "loading" };
        yield { type: "skill", name: "bar", status: "loading" };
        yield { type: "skill", name: "foo", status: "loaded" };
        yield { type: "answer", delta: "ok" };
        yield { type: "done" };
      },
    };
    const { result } = renderHook(() => useAgent(client));
    await act(async () => { await result.current.send("x"); });
    await waitFor(() => expect(result.current.status).toBe("done"));
    expect(result.current.skills).toEqual([
      { name: "foo", status: "loaded" },
      { name: "bar", status: "loading" },
    ]);
  });

  it("skill error 事件携带 error message", async () => {
    const client: AiClient = {
      async *streamChat() {
        yield { type: "skill", name: "x", status: "loading" };
        yield { type: "skill", name: "x", status: "error", error: "boom" };
        yield { type: "done" };
      },
    };
    const { result } = renderHook(() => useAgent(client));
    await act(async () => { await result.current.send("q"); });
    await waitFor(() => expect(result.current.skills[0]?.status).toBe("error"));
    expect(result.current.skills[0]?.error).toBe("boom");
  });

  it("reset 与新 send 都清空 skills", async () => {
    const client: AiClient = {
      async *streamChat() {
        yield { type: "skill", name: "foo", status: "loaded" };
        yield { type: "answer", delta: "a" };
        yield { type: "done" };
      },
    };
    const { result } = renderHook(() => useAgent(client));
    await act(async () => { await result.current.send("q1"); });
    await waitFor(() => expect(result.current.skills.length).toBe(1));
    act(() => result.current.reset());
    expect(result.current.skills).toEqual([]);
    await act(async () => { await result.current.send("q2"); });
    await waitFor(() => expect(result.current.status).toBe("done"));
    // 新一轮的 skills 又只有 foo（因为 client 每次都 yield 一次 foo）
    expect(result.current.skills).toEqual([{ name: "foo", status: "loaded" }]);
  });

  it("history 只保留 user + 最终 assistant，不含 skill 痕迹（仅本轮语义）", async () => {
    const client: AiClient = {
      async *streamChat(messages) {
        // 收到 user + assistant 历史；skill 不该出现在历史里
        for (const m of messages) {
          // 没有 role:"tool" 或 skill 含义
          expect(["user", "assistant"]).toContain(m.role);
        }
        yield { type: "skill", name: "foo", status: "loaded" };
        yield { type: "answer", delta: "好" };
        yield { type: "done" };
      },
    };
    const { result } = renderHook(() => useAgent(client));
    await act(async () => { await result.current.send("Q1"); });
    await waitFor(() => expect(result.current.status).toBe("done"));
    await act(async () => { await result.current.send("Q2"); });
    await waitFor(() => expect(result.current.status).toBe("done"));
  });

  it("initialMessages 种子：初始为 done，answer 取最后 assistant", () => {
    const { client } = recordingClient();
    const seed: ChatMessage[] = [
      { role: "user", content: "Q1" },
      { role: "assistant", content: "A1" },
    ];
    const { result } = renderHook(() =>
      useAgent(client, { initialMessages: seed }),
    );
    expect(result.current.status).toBe("done");
    expect(result.current.answer).toBe("A1");
    expect(result.current.question).toBe("Q1");
  });

  it("initialMessages 种子：末轮 assistant.stopped → 初始 stopped 态", () => {
    const { client } = recordingClient();
    const seed: ChatMessage[] = [
      { role: "user", content: "Q1" },
      { role: "assistant", content: "半截", stopped: true },
    ];
    const { result } = renderHook(() =>
      useAgent(client, { initialMessages: seed }),
    );
    expect(result.current.status).toBe("stopped");
    expect(result.current.answer).toBe("半截");
  });

  it("种子会话续问携带完整历史", async () => {
    const { client, calls } = recordingClient();
    const seed: ChatMessage[] = [
      { role: "user", content: "Q1" },
      { role: "assistant", content: "A1" },
    ];
    const { result } = renderHook(() =>
      useAgent(client, { initialMessages: seed }),
    );
    await act(async () => { await result.current.send("Q2"); });
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]).toEqual([
      { role: "user", content: "Q1" },
      { role: "assistant", content: "A1" },
      { role: "user", content: "Q2" },
    ]);
  });

  it("onTurnComplete 完成后收到完整 messages", async () => {
    const { client } = recordingClient();
    const completed: ChatMessage[][] = [];
    const { result } = renderHook(() =>
      useAgent(client, { onTurnComplete: (m) => completed.push(m) }),
    );
    await act(async () => { await result.current.send("你好"); });
    await waitFor(() => expect(completed.length).toBe(1));
    expect(completed[0]).toEqual([
      { role: "user", content: "你好" },
      { role: "assistant", content: "答案" },
    ]);
  });

  it("sources 事件写入 state（整体替换）", async () => {
    const client: AiClient = {
      async *streamChat() {
        yield { type: "sources", sources: [{ index: 1, title: "A", url: "https://a.com" }] };
        yield {
          type: "sources",
          sources: [
            { index: 1, title: "A", url: "https://a.com" },
            { index: 2, title: "B", url: "https://b.com" },
          ],
        };
        yield { type: "answer", delta: "答" };
        yield { type: "done" };
      },
    };
    const { result } = renderHook(() => useAgent(client));
    await act(async () => { await result.current.send("q"); });
    await waitFor(() => expect(result.current.status).toBe("done"));
    expect(result.current.sources).toEqual([
      { index: 1, title: "A", url: "https://a.com" },
      { index: 2, title: "B", url: "https://b.com" },
    ]);
  });

  it("onTurnComplete 的 assistant 消息携带本轮 sources", async () => {
    const completed: ChatMessage[][] = [];
    const client: AiClient = {
      async *streamChat() {
        yield { type: "sources", sources: [{ index: 1, title: "A", url: "https://a.com" }] };
        yield { type: "answer", delta: "答" };
        yield { type: "done" };
      },
    };
    const { result } = renderHook(() =>
      useAgent(client, { onTurnComplete: (m) => completed.push(m) }),
    );
    await act(async () => { await result.current.send("q"); });
    await waitFor(() => expect(completed.length).toBe(1));
    expect(completed[0]).toEqual([
      { role: "user", content: "q" },
      {
        role: "assistant",
        content: "答",
        sources: [{ index: 1, title: "A", url: "https://a.com" }],
      },
    ]);
  });

  it("reset 与新 send 清空 sources", async () => {
    const client: AiClient = {
      async *streamChat() {
        yield { type: "sources", sources: [{ index: 1, title: "A", url: "https://a.com" }] };
        yield { type: "answer", delta: "a" };
        yield { type: "done" };
      },
    };
    const { result } = renderHook(() => useAgent(client));
    await act(async () => { await result.current.send("q1"); });
    await waitFor(() => expect(result.current.sources.length).toBe(1));
    act(() => result.current.reset());
    expect(result.current.sources).toEqual([]);
  });

  it("initialMessages 种子：sources 取最后 assistant 的 sources", () => {
    const { client } = recordingClient();
    const seed: ChatMessage[] = [
      { role: "user", content: "Q1" },
      {
        role: "assistant",
        content: "A1",
        sources: [{ index: 1, title: "A", url: "https://a.com" }],
      },
    ];
    const { result } = renderHook(() =>
      useAgent(client, { initialMessages: seed }),
    );
    expect(result.current.sources).toEqual([
      { index: 1, title: "A", url: "https://a.com" },
    ]);
  });

  it("stop 停止：保留半截答案、置 stopped 并落库", async () => {
    const { client } = abortableClient();
    const completed: ChatMessage[][] = [];
    const { result } = renderHook(() =>
      useAgent(client, { onTurnComplete: (m) => completed.push(m) }),
    );
    let p1!: Promise<void>;
    act(() => { p1 = result.current.send("Q1"); });
    await waitFor(() => expect(result.current.answer).toBe("部分答案"));
    act(() => result.current.stop());
    await waitFor(() => expect(result.current.status).toBe("stopped"));
    expect(result.current.answer).toBe("部分答案");
    expect(completed).toEqual([
      [
        { role: "user", content: "Q1" },
        { role: "assistant", content: "部分答案", stopped: true },
      ],
    ]);
    await act(async () => { await p1; });
  });

  it("stop 后续问携带半截答案作为历史", async () => {
    const { client, calls } = abortableClient();
    const { result } = renderHook(() => useAgent(client));
    let p1!: Promise<void>;
    act(() => { p1 = result.current.send("Q1"); });
    await waitFor(() => expect(result.current.answer).toBe("部分答案"));
    act(() => result.current.stop());
    await waitFor(() => expect(result.current.status).toBe("stopped"));
    await act(async () => { await p1; });
    let p2!: Promise<void>;
    act(() => { p2 = result.current.send("Q2"); });
    await waitFor(() => expect(calls.length).toBe(2));
    expect(calls[1]).toEqual([
      { role: "user", content: "Q1" },
      { role: "assistant", content: "部分答案", stopped: true },
      { role: "user", content: "Q2" },
    ]);
    act(() => result.current.stop()); // 收尾第二轮
    await act(async () => { await p2; });
  });

  it("thinking 阶段 stop：置 stopped 且不落库（无半截答案）", async () => {
    const { client } = abortableClient({ type: "thinking", delta: "想" });
    const completed: ChatMessage[][] = [];
    const { result } = renderHook(() =>
      useAgent(client, { onTurnComplete: (m) => completed.push(m) }),
    );
    let p1!: Promise<void>;
    act(() => { p1 = result.current.send("Q1"); });
    await waitFor(() => expect(result.current.status).toBe("thinking"));
    act(() => result.current.stop());
    await waitFor(() => expect(result.current.status).toBe("stopped"));
    expect(result.current.answer).toBe("");
    expect(completed).toEqual([]);
    await act(async () => { await p1; });
  });

  it("非运行中调用 stop 无副作用", () => {
    const { client } = recordingClient();
    const { result } = renderHook(() => useAgent(client));
    act(() => result.current.stop());
    expect(result.current.status).toBe("idle");
  });

  it("reset 在流进行中：清空状态且不把历史写回", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const calls: ChatMessage[][] = [];
    const client: AiClient = {
      async *streamChat(messages) {
        calls.push(messages.map((m) => ({ ...m })));
        yield { type: "answer", delta: "部分" };
        await gate; // 挂起，模拟流进行中；故意不响应 abort
        yield { type: "done" };
      },
    };
    const { result } = renderHook(() => useAgent(client));
    let p1!: Promise<void>;
    act(() => { p1 = result.current.send("Q1"); });
    await waitFor(() => expect(result.current.answer).toBe("部分"));
    act(() => result.current.reset());
    expect(result.current.status).toBe("idle");
    expect(result.current.answer).toBe("");
    release();
    await act(async () => { await p1; });
    await act(async () => { await result.current.send("Q2"); });
    expect(calls[calls.length - 1]).toEqual([{ role: "user", content: "Q2" }]);
  });

  it("流无 done/error 帧提前结束（异常断流）→ error 态、不落库、可重试", async () => {
    const persisted: ChatMessage[][] = [];
    let round = 0;
    const client: AiClient = {
      async *streamChat() {
        round++;
        if (round === 1) {
          yield { type: "thinking", delta: "思考" };
          yield { type: "answer", delta: "半截" };
          return; // 代理超时/服务端异常收尾：流干净关闭，无任何终态帧
        }
        yield { type: "answer", delta: "完整" };
        yield { type: "done" };
      },
    };
    const { result } = renderHook(() =>
      useAgent(client, { onTurnComplete: (m) => persisted.push(m) }),
    );
    await act(async () => { await result.current.send("Q1"); });
    // 不能停在 thinking/answering（会锁死输入框且 stop 已失效），须收尾为 error
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toContain("连接中断");
    expect(persisted).toHaveLength(0); // 与 error 语义一致：不落库

    // 未卡死：可直接重试，第二轮正常完成
    await act(async () => { await result.current.send("Q1 重试"); });
    await waitFor(() => expect(result.current.status).toBe("done"));
    expect(result.current.answer).toBe("完整");
    expect(persisted).toHaveLength(1);
  });

  it("thinking 阶段异常断流（无任何 answer）同样收尾为 error", async () => {
    const client: AiClient = {
      async *streamChat() {
        yield { type: "thinking", delta: "思考中" };
        // 无 answer、无终态帧即结束
      },
    };
    const { result } = renderHook(() => useAgent(client));
    await act(async () => { await result.current.send("Q1"); });
    await waitFor(() => expect(result.current.status).toBe("error"));
  });
});
