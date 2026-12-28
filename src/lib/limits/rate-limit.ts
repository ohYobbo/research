/**
 * 内存滑动窗口限流：按 key（一般为 user.id）双档限制——每分钟 + 每日。
 *
 * 适用前提：本项目以单实例 Node 服务部署（standalone + 进程管理器常驻），
 * 进程内 Map 即全量状态；若未来多实例横向扩容，需换共享存储（如 Redis）。
 * 进程重启计数清零——限流是防滥用的软限制，可接受。
 */

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
// 每 N 次检查做一次全表清扫，回收长期不活跃 key 占用的内存
const SWEEP_EVERY = 1_000;

export interface RateLimitResult {
  allowed: boolean;
  /** 被哪一档拦下 */
  scope?: "minute" | "day";
  /** 建议客户端等待的秒数（窗口内最早一条过期的时刻） */
  retryAfterSeconds?: number;
}

export interface RateLimiter {
  check(key: string): RateLimitResult;
}

export function createRateLimiter(opts: {
  perMinute: number;
  perDay: number;
  /** 测试注入时钟；缺省 Date.now */
  now?: () => number;
}): RateLimiter {
  const { perMinute, perDay } = opts;
  const now = opts.now ?? Date.now;
  // 各 key 的通过时间戳（升序），只保留 24h 窗口内的
  const hits = new Map<string, number[]>();
  let checksSinceSweep = 0;

  const prune = (list: number[], t: number) => {
    let expired = 0;
    while (expired < list.length && list[expired] <= t - DAY_MS) expired++;
    if (expired > 0) list.splice(0, expired);
  };

  return {
    check(key: string): RateLimitResult {
      const t = now();

      if (++checksSinceSweep >= SWEEP_EVERY) {
        checksSinceSweep = 0;
        for (const [k, list] of hits) {
          prune(list, t);
          if (list.length === 0) hits.delete(k);
        }
      }

      let list = hits.get(key);
      if (!list) {
        list = [];
        hits.set(key, list);
      }
      prune(list, t);

      if (list.length >= perDay) {
        return {
          allowed: false,
          scope: "day",
          retryAfterSeconds: Math.max(1, Math.ceil((list[0] + DAY_MS - t) / 1000)),
        };
      }

      const minuteStart = t - MINUTE_MS;
      let inMinute = 0;
      for (let i = list.length - 1; i >= 0 && list[i] > minuteStart; i--) inMinute++;
      if (inMinute >= perMinute) {
        const oldestInMinute = list[list.length - inMinute];
        return {
          allowed: false,
          scope: "minute",
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((oldestInMinute + MINUTE_MS - t) / 1000),
          ),
        };
      }

      list.push(t);
      return { allowed: true };
    },
  };
}

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

// /api/chat 的进程级限流器。按当前 env 配置缓存：配置不变即同一实例（生产即单例）；
// 配置变化（如测试 stubEnv）则重建，避免把 env 固化在模块加载期。
let cached: { config: string; limiter: RateLimiter } | undefined;

export function getChatRateLimiter(): RateLimiter {
  const perMinute = envInt("CHAT_RATE_PER_MINUTE", 10);
  const perDay = envInt("CHAT_RATE_PER_DAY", 200);
  const config = `${perMinute}/${perDay}`;
  if (!cached || cached.config !== config) {
    cached = { config, limiter: createRateLimiter({ perMinute, perDay }) };
  }
  return cached.limiter;
}
