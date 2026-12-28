import { describe, it, expect } from "vitest";
import { createMockClient } from "./mock-client";
import type { AiEvent } from "./types";

describe("mock-client", () => {
  it("先发若干 thinking，再发若干 answer，最后 done", async () => {
    const client = createMockClient({ thinkingStepMs: 0, answerCharMs: 0 });
    const events: AiEvent[] = [];
    for await (const ev of client.streamChat([{ role: "user", content: "你好" }])) events.push(ev);

    const types = events.map((e) => e.type);
    expect(types.filter((t) => t === "thinking").length).toBeGreaterThan(0);
    expect(types.filter((t) => t === "answer").length).toBeGreaterThan(0);

    const lastThinking = types.lastIndexOf("thinking");
    const firstAnswer = types.indexOf("answer");
    expect(lastThinking).toBeLessThan(firstAnswer);
    expect(types[types.length - 1]).toBe("done");
  });

  it("answer 增量拼接成非空文本", async () => {
    const client = createMockClient({ thinkingStepMs: 0, answerCharMs: 0 });
    let answer = "";
    for await (const ev of client.streamChat([{ role: "user", content: "hi" }])) {
      if (ev.type === "answer") answer += ev.delta;
    }
    expect(answer.length).toBeGreaterThan(0);
  });
});
