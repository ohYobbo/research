/**
 * 请求级共享字符预算。
 *
 * 背景：每个 untrusted 工具原先各自持有独立的结果上限（xhs 是模块内硬编码的 48k），
 * 单工具时没问题，但工具一多，「各自都不超标」不等于「合起来不超标」——同一轮对话里
 * 调两次 xhs 再调一次 gzh，上下文就被外部数据吃穿了，用户的真实问题反而被挤出窗口。
 *
 * 这里把额度收到请求级的一个池子：先到先得，后来的工具拿剩余额度，池空了就只能拿到空结果。
 * 与限流（次数上限）是两道正交的闸——次数管调用频次，预算管上下文体积。
 */

/**
 * 请求级 untrusted 结果总预算：env `UNTRUSTED_RESULT_BUDGET_CHARS` 可配，默认 48000。
 *
 * 48000 沿用 xhs 原先的单次上限数值，但语义已经收紧——原来是「每个工具每次各 48k」
 * （两次 xhs 就能吃 96k），现在是「本请求所有 untrusted 工具合计 48k」。
 */
export const DEFAULT_UNTRUSTED_BUDGET_CHARS = 48_000;

export interface CharBudget {
  /** 池中剩余字符额度 */
  remaining(): number;
  /**
   * 逐条纳入候选项直到序列化长度超出剩余额度，返回放得下的前 n 条，
   * 并按实际占用扣减池子。序列化函数由调用方给，因为每个工具的包装结构不同。
   */
  fitItems<T>(candidates: T[], serialize: (items: T[]) => string): T[];
  /**
   * 单段文本裁剪：先按 maxPerItem 截断（防单条过长挤占他人），再受限于池中剩余额度，
   * 扣减实际占用后返回。池已空时返回空串。
   */
  clip(text: string, maxPerItem: number): string;
}

export function createCharBudget(
  totalChars: number = DEFAULT_UNTRUSTED_BUDGET_CHARS,
): CharBudget {
  let remaining = Math.max(0, Math.floor(totalChars));

  return {
    remaining: () => remaining,

    fitItems<T>(candidates: T[], serialize: (items: T[]) => string): T[] {
      if (remaining <= 0) return [];
      const kept: T[] = [];
      let usedChars = 0;
      for (const candidate of candidates) {
        const next = [...kept, candidate];
        const size = serialize(next).length;
        if (size > remaining) break;
        kept.push(candidate);
        usedChars = size;
      }
      remaining -= usedChars;
      return kept;
    },

    clip(text: string, maxPerItem: number): string {
      if (remaining <= 0) return "";
      const capped = text.slice(0, Math.max(0, maxPerItem));
      const taken = capped.slice(0, remaining);
      remaining -= taken.length;
      return taken;
    },
  };
}

/** 从 env 读总预算，非法/非正数回落默认值 */
export function resolveBudgetChars(): number {
  const n = Number(process.env.UNTRUSTED_RESULT_BUDGET_CHARS);
  return Number.isFinite(n) && n > 0
    ? Math.floor(n)
    : DEFAULT_UNTRUSTED_BUDGET_CHARS;
}
