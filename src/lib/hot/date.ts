/**
 * 热榜的日期键工具：一律用 **Asia/Shanghai** 的日历日。
 *
 * 为什么不用 UTC：`hot_snapshots` 的唯一键是 `(platform, captured_date)`，而榜单是按
 * 北京时间的「今天」滚动的。用 UTC 日期做键，每天 08:00 前（UTC 仍在前一天）抓到的
 * 快照会被算进前一天，跟上游口径错开一天。
 */

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

const SHANGHAI_YMD = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** 某时刻在 Asia/Shanghai 的日历日，形如 `2026-07-27` */
export function shanghaiDate(now: Date = new Date()): string {
  return SHANGHAI_YMD.format(now);
}

/**
 * 在 YYYY-MM-DD 上加减天数，纯日历运算（走 UTC 正午避开 DST 与时区偏移，
 * 只取日期部分故与时区无关）。
 */
export function shiftYmd(ymd: string, days: number): string {
  if (!YMD_RE.test(ymd)) throw new Error(`日期必须是 YYYY-MM-DD：${ymd}`);
  const base = new Date(`${ymd}T12:00:00.000Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

export function isYmd(value: unknown): value is string {
  return typeof value === "string" && YMD_RE.test(value);
}

/** 两个日历日相差的天数（a - b），用于「连续在榜」与 stale 判定 */
export function daysBetween(a: string, b: string): number {
  const ta = Date.parse(`${a}T12:00:00.000Z`);
  const tb = Date.parse(`${b}T12:00:00.000Z`);
  return Math.round((ta - tb) / 86_400_000);
}
