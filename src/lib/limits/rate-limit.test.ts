import { describe, it, expect, vi, afterEach } from "vitest";
import { createRateLimiter, getChatRateLimiter } from "./rate-limit";

/** 可推进的假时钟 */
function fakeClock(start = 1_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe("createRateLimiter", () => {
  it("分钟档：达到上限后拒绝，窗口滑过后放行", () => {
    const clock = fakeClock();
    const limiter = createRateLimiter({ perMinute: 2, perDay: 100, now: clock.now });

    expect(limiter.check("u1").allowed).toBe(true);
    expect(limiter.check("u1").allowed).toBe(true);

    const blocked = limiter.check("u1");
    expect(blocked.allowed).toBe(false);
    expect(blocked.scope).toBe("minute");
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(60);

    // 最早一条滑出 60s 窗口后应放行
    clock.advance(61_000);
    expect(limiter.check("u1").allowed).toBe(true);
  });

  it("每日档：达到上限后拒绝，即使分钟窗已空", () => {
    const clock = fakeClock();
    const limiter = createRateLimiter({ perMinute: 100, perDay: 3, now: clock.now });

    for (let i = 0; i < 3; i++) {
      expect(limiter.check("u1").allowed).toBe(true);
      clock.advance(120_000); // 每次间隔 2 分钟，分钟窗互不重叠
    }
    const blocked = limiter.check("u1");
    expect(blocked.allowed).toBe(false);
    expect(blocked.scope).toBe("day");

    // 24h 后最早一条过期，重新放行
    clock.advance(24 * 60 * 60 * 1000);
    expect(limiter.check("u1").allowed).toBe(true);
  });

  it("不同 key 互不影响", () => {
    const clock = fakeClock();
    const limiter = createRateLimiter({ perMinute: 1, perDay: 100, now: clock.now });

    expect(limiter.check("u1").allowed).toBe(true);
    expect(limiter.check("u1").allowed).toBe(false);
    expect(limiter.check("u2").allowed).toBe(true);
  });

  it("被拒绝的请求不计入窗口（不惩罚重试）", () => {
    const clock = fakeClock();
    const limiter = createRateLimiter({ perMinute: 1, perDay: 2, now: clock.now });

    expect(limiter.check("u1").allowed).toBe(true);
    // 连续多次被分钟档拒绝，不应消耗每日额度
    for (let i = 0; i < 10; i++) {
      expect(limiter.check("u1").allowed).toBe(false);
    }
    clock.advance(61_000);
    expect(limiter.check("u1").allowed).toBe(true); // 每日额度只用掉 1，仍有余量
  });
});

describe("getChatRateLimiter", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("同配置返回同一实例，配置变化重建", () => {
    vi.stubEnv("CHAT_RATE_PER_MINUTE", "7");
    vi.stubEnv("CHAT_RATE_PER_DAY", "70");
    const a = getChatRateLimiter();
    expect(getChatRateLimiter()).toBe(a);

    vi.stubEnv("CHAT_RATE_PER_MINUTE", "8");
    expect(getChatRateLimiter()).not.toBe(a);
  });

  it("非法 env 回落默认值（不抛错、可用）", () => {
    vi.stubEnv("CHAT_RATE_PER_MINUTE", "abc");
    vi.stubEnv("CHAT_RATE_PER_DAY", "-1");
    expect(getChatRateLimiter().check("u1").allowed).toBe(true);
  });
});
