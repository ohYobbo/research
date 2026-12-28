import type {
  AiClient,
  AiEvent,
  ChatMessage,
  StreamChatOptions,
} from "./types";

export function createApiClient(endpoint = "/api/chat"): AiClient {
  return {
    async *streamChat(
      messages: ChatMessage[],
      opts?: StreamChatOptions,
      signal?: AbortSignal,
    ) {
      const attachedDocIds = opts?.attachedDocIds;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          messages,
          // 仅有附件时才带，保持无附件请求体不变
          ...(attachedDocIds && attachedDocIds.length > 0
            ? { attachedDocIds }
            : {}),
        }),
        signal,
      });

      if (!res.ok || !res.body) {
        yield { type: "error", message: "请求失败，请稍后重试" } as AiEvent;
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const frames = buf.split("\n\n");
          buf = frames.pop() ?? "";
          for (const frame of frames) {
            const line = frame.trim();
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (payload === "[DONE]") return;
            try {
              yield JSON.parse(payload) as AiEvent;
            } catch {
              // 跳过解析失败的帧
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
    },
  };
}
