import { describe, it, expect } from "vitest";
import { pairUp } from "./turns";
import type { ChatMessage } from "./types";

describe("pairUp", () => {
  it("把交替消息配对成轮", () => {
    const msgs: ChatMessage[] = [
      { role: "user", content: "Q1" },
      { role: "assistant", content: "A1" },
      { role: "user", content: "Q2" },
      { role: "assistant", content: "A2" },
    ];
    expect(pairUp(msgs)).toEqual([
      { question: "Q1", answer: "A1" },
      { question: "Q2", answer: "A2" },
    ]);
  });

  it("空数组 → 空", () => {
    expect(pairUp([])).toEqual([]);
  });

  it("助手消息带 sources 时，轮也带上 sources", () => {
    const msgs: ChatMessage[] = [
      { role: "user", content: "Q1" },
      {
        role: "assistant",
        content: "A1",
        sources: [{ index: 1, title: "A", url: "https://a.com" }],
      },
    ];
    expect(pairUp(msgs)).toEqual([
      {
        question: "Q1",
        answer: "A1",
        sources: [{ index: 1, title: "A", url: "https://a.com" }],
      },
    ]);
  });

  it("user 消息带 attachments 时，轮也带上 attachments", () => {
    const msgs: ChatMessage[] = [
      {
        role: "user",
        content: "Q1",
        attachments: [{ id: "d1", name: "手册.txt" }],
      },
      { role: "assistant", content: "A1" },
    ];
    expect(pairUp(msgs)).toEqual([
      {
        question: "Q1",
        answer: "A1",
        attachments: [{ id: "d1", name: "手册.txt" }],
      },
    ]);
  });

  it("助手消息带 stopped 时，轮也带上 stopped", () => {
    const msgs: ChatMessage[] = [
      { role: "user", content: "Q1" },
      { role: "assistant", content: "半截", stopped: true },
    ];
    expect(pairUp(msgs)).toEqual([
      { question: "Q1", answer: "半截", stopped: true },
    ]);
  });

  it("末尾落单 user → answer 为空串，不丢提问", () => {
    const msgs: ChatMessage[] = [
      { role: "user", content: "Q1" },
      { role: "assistant", content: "A1" },
      { role: "user", content: "Q2" },
    ];
    expect(pairUp(msgs)).toEqual([
      { question: "Q1", answer: "A1" },
      { question: "Q2", answer: "" },
    ]);
  });
});
