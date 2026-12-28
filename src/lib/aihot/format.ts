import { shanghaiDate } from "@/lib/hot/date";

/**
 * AI 热点卡片上的时间**展示**格式化。
 *
 * 为什么要相对时间：这个数据源是全天滚动流入的（上游文档：new items flow in all day），
 * 一条是「20 分钟前」还是「4 天前」直接决定它值不值得点。绝对时间戳要读者自己心算，
 * 而心算的结果才是他真正想要的那个信息。
 *
 * 超过一周就切回绝对日期（按 Asia/Shanghai 的日历日）——「9 天前」这种说法已经比
 * 「07-20」更难定位了，相对时间的优势到此为止。
 */
export function formatRelativeTime(
  iso: string,
  now: Date = new Date(),
): string {
  const t = Date.parse(iso);
  // 解析不了就不显示：宁可少一行 meta，也不要在卡片上印一个 "Invalid Date"
  if (!Number.isFinite(t)) return "";

  const diffMs = now.getTime() - t;
  // 上游时钟略快于我们时（几秒的漂移）会算出负数，当成「刚刚」而不是「-1 分钟前」
  if (diffMs < 60_000) return "刚刚";

  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes} 分钟前`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;

  const days = Math.floor(hours / 24);
  if (days <= 7) return `${days} 天前`;

  return shanghaiDate(new Date(t)).slice(5); // YYYY-MM-DD → MM-DD
}
