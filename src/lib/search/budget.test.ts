import { describe, expect, it } from "vitest";

import {
  DEFAULT_UNTRUSTED_BUDGET_CHARS,
  createCharBudget,
  resolveBudgetChars,
} from "./budget";

const json = (items: unknown[]) => JSON.stringify(items);

describe("createCharBudget", () => {
  it("逐条纳入直到超出剩余额度，并按实际占用扣减", () => {
    const budget = createCharBudget(30);
    // ["aaaa"] = 8 字符，加一条 +7：两条 15、三条 22、四条 29、五条 36（超）
    const kept = budget.fitItems(["aaaa", "bbbb", "cccc", "dddd", "eeee"], json);

    expect(kept).toEqual(["aaaa", "bbbb", "cccc", "dddd"]);
    expect(budget.remaining()).toBe(1);
  });

  it("多个工具共享同一个池：先到先得，后来者只拿得到剩余额度", () => {
    const budget = createCharBudget(30);
    const first = budget.fitItems(["aaaa", "bbbb", "cccc"], json); // 占 22
    expect(first).toHaveLength(3);

    // 池里只剩 8 字符，第二个工具最多放下一条（["x"] = 5，["x","y"] = 9 超）
    const second = budget.fitItems(["x", "y", "z"], json);
    expect(second).toEqual(["x"]);
    expect(budget.remaining()).toBe(3);
  });

  it("池空之后所有工具都拿到空结果，不会透支", () => {
    const budget = createCharBudget(8);
    budget.fitItems(["aaaa"], json); // ["aaaa"] = 8，正好占满
    expect(budget.remaining()).toBe(0);

    expect(budget.fitItems(["b"], json)).toEqual([]);
    expect(budget.clip("hello", 100)).toBe("");
    expect(budget.remaining()).toBe(0);
  });

  it("单条过长时先按 maxPerItem 截断，再受剩余额度约束", () => {
    const budget = createCharBudget(100);
    expect(budget.clip("x".repeat(500), 20)).toHaveLength(20);
    expect(budget.remaining()).toBe(80);

    // 剩余 80，单条上限 200，实际只能拿 80
    expect(budget.clip("y".repeat(500), 200)).toHaveLength(80);
    expect(budget.remaining()).toBe(0);
  });

  it("单条就超预算时整条放不下，返回空数组且不扣额度", () => {
    const budget = createCharBudget(4);
    expect(budget.fitItems(["aaaa"], json)).toEqual([]);
    expect(budget.remaining()).toBe(4);
  });

  it("非正数总额按 0 处理，不产生负预算", () => {
    const budget = createCharBudget(-100);
    expect(budget.remaining()).toBe(0);
    expect(budget.fitItems(["a"], json)).toEqual([]);
  });
});

describe("resolveBudgetChars", () => {
  const key = "UNTRUSTED_RESULT_BUDGET_CHARS";
  const restore = (v: string | undefined) => {
    if (v === undefined) delete process.env[key];
    else process.env[key] = v;
  };

  it("读 env 正整数，非法值回落默认", () => {
    const original = process.env[key];
    try {
      process.env[key] = "12345";
      expect(resolveBudgetChars()).toBe(12345);

      for (const bad of ["0", "-5", "abc", ""]) {
        process.env[key] = bad;
        expect(resolveBudgetChars()).toBe(DEFAULT_UNTRUSTED_BUDGET_CHARS);
      }

      delete process.env[key];
      expect(resolveBudgetChars()).toBe(DEFAULT_UNTRUSTED_BUDGET_CHARS);
    } finally {
      restore(original);
    }
  });
});
