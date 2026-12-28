import { describe, it, expect, vi, afterEach } from "vitest";
import { createApiClient } from "./api-client";
import type { AiEvent } from "./types";

function sseResponse(text: string) {
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode(text));
      c.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

afterEach(() => vi.restoreAllMocks());

describe("createApiClient", () => {
  it("解析 SSE 帧为 AiEvent 序列", async () => {
    const body =
      'data: {"type":"thinking","delta":"想"}\n\n' +
      'data: {"type":"answer","delta":"答"}\n\n' +
      'data: {"type":"done"}\n\n' +
      "data: [DONE]\n\n";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse(body)));
    const client = createApiClient();
    const events: AiEvent[] = [];
    for await (const ev of client.streamChat([{ role: "user", content: "x" }]))
      events.push(ev);
    expect(events).toEqual([
      { type: "thinking", delta: "想" },
      { type: "answer", delta: "答" },
      { type: "done" },
    ]);
  });

  it("skill 帧被直通", async () => {
    const body =
      'data: {"type":"skill","name":"foo","status":"loading"}\n\n' +
      'data: {"type":"skill","name":"foo","status":"loaded"}\n\n' +
      "data: [DONE]\n\n";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sseResponse(body)));
    const client = createApiClient();
    const events: AiEvent[] = [];
    for await (const ev of client.streamChat([{ role: "user", content: "x" }]))
      events.push(ev);
    expect(events).toEqual([
      { type: "skill", name: "foo", status: "loading" },
      { type: "skill", name: "foo", status: "loaded" },
    ]);
  });

  it("非 2xx → error 事件", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("err", { status: 500 })),
    );
    const client = createApiClient();
    const events: AiEvent[] = [];
    for await (const ev of client.streamChat([{ role: "user", content: "x" }]))
      events.push(ev);
    expect(events).toEqual([{ type: "error", message: "请求失败，请稍后重试" }]);
  });
});
