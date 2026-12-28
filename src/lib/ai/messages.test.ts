import { describe, it, expect } from "vitest";
import { asChatMessages } from "./messages";

describe("asChatMessages（DB jsonb 形状校验）", () => {
  it("非数组（null/对象/字符串）→ 空数组", () => {
    expect(asChatMessages(null)).toEqual([]);
    expect(asChatMessages(undefined)).toEqual([]);
    expect(asChatMessages({ role: "user" })).toEqual([]);
    expect(asChatMessages("[]")).toEqual([]);
  });

  it("合法消息原样通过（含 sources/attachments/stopped）", () => {
    const msgs = [
      { role: "user", content: "q", attachments: [{ id: "d1", name: "a.txt" }] },
      {
        role: "assistant",
        content: "a",
        sources: [{ index: 1, title: "T", url: "https://x" }],
        stopped: true,
      },
    ];
    expect(asChatMessages(msgs)).toEqual(msgs);
  });

  it("骨架不合法的条目整条丢弃（role 异形 / content 非字符串 / 非对象）", () => {
    const out = asChatMessages([
      { role: "user", content: "ok" },
      { role: "robot", content: "x" },
      { role: "assistant", content: 42 },
      "损坏的字符串",
      null,
      ["嵌套数组"],
    ]);
    expect(out).toEqual([{ role: "user", content: "ok" }]);
  });

  it("可选字段异形 → 丢字段留条目（不至于整条消失或进渲染层崩掉）", () => {
    const out = asChatMessages([
      {
        role: "user",
        content: "q",
        attachments: "不是数组",
      },
      {
        role: "assistant",
        content: "a",
        sources: [{ index: "一", title: 3 }, { index: 1, title: "合法" }],
        stopped: "yes",
      },
    ]);
    expect(out).toEqual([
      { role: "user", content: "q" },
      { role: "assistant", content: "a", sources: [{ index: 1, title: "合法" }] },
    ]);
  });

  it("多余未知字段被剥除（字段序稳定，供乐观锁同轮 stringify 判重）", () => {
    const out = asChatMessages([
      { role: "user", content: "q", legacy_field: 1 },
    ]);
    expect(out).toEqual([{ role: "user", content: "q" }]);
    expect(JSON.stringify(out[0])).toBe('{"role":"user","content":"q"}');
  });
});
