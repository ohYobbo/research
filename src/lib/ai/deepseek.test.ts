import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: mocks.create } };
  },
}));

import { streamDeepSeek } from "./deepseek";
import type { AiEvent, ChatMessage } from "./types";

function fakeStream(chunks: unknown[]) {
  return {
    async *[Symbol.asyncIterator]() {
      for (const c of chunks) yield c;
    },
  };
}
const msgs: ChatMessage[] = [{ role: "user", content: "hi" }];

describe("streamDeepSeek", () => {
  beforeEach(() => {
    mocks.create.mockReset();
    process.env.DEEPSEEK_API_KEY = "sk-test";
  });

  it("reasoning_content→thinking、content→answer，最后 done", async () => {
    mocks.create.mockResolvedValue(
      fakeStream([
        { choices: [{ delta: { reasoning_content: "想一下" } }] },
        { choices: [{ delta: { content: "答案" } }] },
      ]),
    );
    const events: AiEvent[] = [];
    for await (const ev of streamDeepSeek(msgs)) events.push(ev);
    expect(events).toEqual([
      { type: "thinking", delta: "想一下" },
      { type: "answer", delta: "答案" },
      { type: "done" },
    ]);
  });

  it("缺少 API key → error", async () => {
    delete process.env.DEEPSEEK_API_KEY;
    const events: AiEvent[] = [];
    for await (const ev of streamDeepSeek(msgs)) events.push(ev);
    expect(events).toEqual([
      { type: "error", message: "服务未配置 DEEPSEEK_API_KEY" },
    ]);
  });

  it("SDK 抛错 → error", async () => {
    mocks.create.mockRejectedValue(new Error("boom"));
    const events: AiEvent[] = [];
    for await (const ev of streamDeepSeek(msgs)) events.push(ev);
    expect(events.at(-1)).toEqual({
      type: "error",
      message: "调用模型失败，请稍后重试",
    });
  });

  it("tool_calls 跨多帧拼接：id/name/arguments 分散后汇成一个 tool_call_complete", async () => {
    mocks.create.mockResolvedValue(
      fakeStream([
        // 第 1 帧：仅 id
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_a", type: "function", function: { name: "" } }] } }] },
        // 第 2 帧：函数名
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "load_skill" } }] } }] },
        // 第 3 帧：arguments 第一段
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"na' } }] } }] },
        // 第 4 帧：arguments 后半
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'me":"foo"}' } }] } }] },
      ]),
    );
    const events: AiEvent[] = [];
    for await (const ev of streamDeepSeek(msgs, { tools: [{ type: "function", function: { name: "load_skill", description: "x", parameters: { type: "object", properties: {} } } }] })) {
      events.push(ev);
    }
    expect(events).toEqual([
      {
        type: "tool_call_complete",
        calls: [{ id: "call_a", name: "load_skill", arguments: '{"name":"foo"}' }],
      },
      { type: "done" },
    ]);
  });

  it("多个并发 tool_calls 按 index 累积", async () => {
    mocks.create.mockResolvedValue(
      fakeStream([
        { choices: [{ delta: { tool_calls: [
          { index: 0, id: "c0", function: { name: "load_skill", arguments: '{"name":"a"}' } },
          { index: 1, id: "c1", function: { name: "load_skill", arguments: '{"name":"b"}' } },
        ] } }] },
      ]),
    );
    const events: AiEvent[] = [];
    for await (const ev of streamDeepSeek(msgs, { tools: [] })) events.push(ev);
    expect(events[0]).toEqual({
      type: "tool_call_complete",
      calls: [
        { id: "c0", name: "load_skill", arguments: '{"name":"a"}' },
        { id: "c1", name: "load_skill", arguments: '{"name":"b"}' },
      ],
    });
  });

  it("thinking/answer 与 tool_calls 并存：先正常 yield 再发 tool_call_complete", async () => {
    mocks.create.mockResolvedValue(
      fakeStream([
        { choices: [{ delta: { reasoning_content: "思考" } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "c", function: { name: "load_skill", arguments: '{"name":"x"}' } }] } }] },
      ]),
    );
    const events: AiEvent[] = [];
    for await (const ev of streamDeepSeek(msgs, { tools: [] })) events.push(ev);
    expect(events).toEqual([
      { type: "thinking", delta: "思考" },
      {
        type: "tool_call_complete",
        calls: [{ id: "c", name: "load_skill", arguments: '{"name":"x"}' }],
        reasoningContent: "思考",
      },
      { type: "done" },
    ]);
  });

  it("systemSuffix 拼到默认 system prompt 之后", async () => {
    mocks.create.mockResolvedValue(fakeStream([]));
    for await (const _ of streamDeepSeek(msgs, { systemSuffix: "\n\n## 可用技能\n- foo — bar" })) {
      void _;
    }
    const call = mocks.create.mock.calls[0]?.[0] as { messages: Array<{ role: string; content: string }>; tools?: unknown };
    expect(call.messages[0].role).toBe("system");
    expect(call.messages[0].content).toContain("可用技能");
    expect(call.messages[0].content).toContain("foo — bar");
  });

  it("基础 system prompt 含强制简体中文思考/回答指令", async () => {
    mocks.create.mockResolvedValue(fakeStream([]));
    for await (const _ of streamDeepSeek(msgs)) void _;
    const call = mocks.create.mock.calls[0]?.[0] as {
      messages: Array<{ role: string; content: string }>;
    };
    expect(call.messages[0].role).toBe("system");
    expect(call.messages[0].content).toContain("必须使用简体中文");
  });

  it("tools 入参透传给 OpenAI SDK", async () => {
    mocks.create.mockResolvedValue(fakeStream([]));
    const tools = [{ type: "function" as const, function: { name: "load_skill", description: "x", parameters: { type: "object", properties: {} } } }];
    for await (const _ of streamDeepSeek(msgs, { tools })) void _;
    const call = mocks.create.mock.calls[0]?.[0] as { tools?: unknown };
    expect(call.tools).toEqual(tools);
  });
});
