import type { AiClient, ChatMessage, StreamChatOptions } from "./types";

const THINKING_STEPS = [
  "解析问题意图与关键信息……",
  "检索相关知识与上下文……",
  "拆解为可执行的子问题……",
  "组织回答结构、整理论据……",
];

const ANSWER =
  "这是一段示例回答。当前内容由 mock 数据生成，用于演示思考过程的流式展示与回答的渐变打字效果。后续接入真实模型 API 后，这里会替换为模型的真实输出，而页面与数据层接口保持不变。";

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    });
  });
}

export interface MockClientOptions {
  thinkingStepMs?: number;
  answerCharMs?: number;
}

export function createMockClient(options: MockClientOptions = {}): AiClient {
  const thinkingStepMs = options.thinkingStepMs ?? 300;
  const answerCharMs = options.answerCharMs ?? 40;

  return {
    async *streamChat(
      _messages: ChatMessage[],
      _opts?: StreamChatOptions,
      signal?: AbortSignal,
    ) {
      for (const step of THINKING_STEPS) {
        await delay(thinkingStepMs, signal);
        yield { type: "thinking", delta: step + "\n" } as const;
      }
      for (const ch of Array.from(ANSWER)) {
        await delay(answerCharMs, signal);
        yield { type: "answer", delta: ch } as const;
      }
      yield { type: "done" } as const;
    },
  };
}
