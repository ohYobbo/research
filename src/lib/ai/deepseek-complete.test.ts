import { describe, it, expect, vi, beforeEach } from "vitest";

const create = vi.fn();
const ctor = vi.fn();
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: (...a: unknown[]) => create(...a) } };
    constructor(opts: unknown) {
      ctor(opts);
    }
  },
}));

import { completeDeepSeek } from "./deepseek";

const ok = (content: string) => ({ choices: [{ message: { content } }] });

beforeEach(() => {
  create.mockReset();
  ctor.mockReset();
  process.env.DEEPSEEK_API_KEY = "test-key";
});

describe("completeDeepSeek", () => {
  it("返回模型输出（已 trim）", async () => {
    create.mockResolvedValue(ok("  一个标题  "));
    await expect(completeDeepSeek([{ role: "user", content: "hi" }])).resolves.toBe("一个标题");
  });

  // 关键回归：v4-pro 默认开 thinking，reasoning 与 content 共用 max_tokens 预算 →
  // 不显式关掉的话 content 恒为空（实测 64/512 预算均被 reasoning 吃光）。
  it("必须显式关闭 thinking，否则 reasoning 会吃光 max_tokens 预算", async () => {
    create.mockResolvedValue(ok("标题"));
    await completeDeepSeek([{ role: "user", content: "hi" }]);
    expect(create.mock.calls[0][0]).toMatchObject({
      stream: false,
      thinking: { type: "disabled" },
    });
  });

  // 关键回归：openai-node 默认 timeout=10min、maxRetries=2 且超时也重试（最坏 ~30 分钟）。
  // 这个调用挂在同步导出主流程上，必须卡死超时且不重试，否则慢等于把导出拖成网关超时。
  it("必须设置有限超时且不重试（不能把导出主流程拖垮）", async () => {
    create.mockResolvedValue(ok("标题"));
    await completeDeepSeek([{ role: "user", content: "hi" }]);
    const opts = ctor.mock.calls[0][0] as { timeout: number; maxRetries: number };
    expect(opts.maxRetries).toBe(0);
    expect(opts.timeout).toBeGreaterThan(0);
    expect(opts.timeout).toBeLessThanOrEqual(15_000);
  });

  it("调用抛错（超时/网络/限流）：吞掉并返回 null 交调用方回退", async () => {
    create.mockRejectedValue(new Error("timeout"));
    await expect(completeDeepSeek([{ role: "user", content: "hi" }])).resolves.toBeNull();
  });

  it("返回空内容：返回 null", async () => {
    create.mockResolvedValue(ok("   "));
    await expect(completeDeepSeek([{ role: "user", content: "hi" }])).resolves.toBeNull();
  });

  it("未配 key：直接 null，不发请求", async () => {
    delete process.env.DEEPSEEK_API_KEY;
    await expect(completeDeepSeek([{ role: "user", content: "hi" }])).resolves.toBeNull();
    expect(create).not.toHaveBeenCalled();
  });
});
