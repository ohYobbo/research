import type { HotItem, HotSnapshot } from "@/lib/hot/types";
import { isYmd } from "@/lib/hot/date";

import {
  asRecord,
  getRedfoxArray,
  type RedfoxRequestOptions,
  safeHttpUrl,
  text,
} from "./redfox-common";

/**
 * 小红书爆款日榜（Redfox `cozeSkill/getXhsCozeSkillDataOne`，GET）。
 *
 * **上游有滞后，且滞后天数会漂**。实探 2026-07-27：
 * - `rankDate` 传当天 → `code=2000` 但 `data` 是**空数组**（静默空，不是报错）；
 * - 传 D-1 起往前都有 50 条。计划原先按「滞后约 2 天」写死 D-2，实测当天是 D-1。
 *
 * 所以本模块只做「给定 rankDate 抓一次」这一件事，**不在这里写死滞后天数**——
 * 往前找哪一天有数据是调用方（`lib/hot/snapshots.ts`）的策略，那里才知道
 * 自己在同步链路还是后台链路、能花多少时间。
 *
 * `category` 传不存在的分类上游返回 `code=3203`（且声明未扣积分），
 * 故只放行白名单里的分类。
 */

const ENDPOINT = "cozeSkill/getXhsCozeSkillDataOne";
const SOURCE = ENDPOINT;
export const XHS_RANK_DEFAULT_CATEGORY = "综合全部";

const MAX_TITLE_CHARS = 120;
/** 笔记正文摘要：实探中位 31 字、最长 972 字，截到 120 足够看清选题又不吃预算 */
const MAX_EXCERPT_CHARS = 120;
const MAX_ITEMS = 50;

function normalizeItem(value: unknown, rank: number): HotItem | null {
  const item = asRecord(value);
  if (!item) return null;
  const title = text(item.title, MAX_TITLE_CHARS);
  if (!title) return null;
  const stats = asRecord(item.anaAdd);
  const author = text(item.userName, 60);
  const excerpt = text(item.desc, MAX_EXCERPT_CHARS);
  return {
    // 上游没有 index 字段，但实探确认返回顺序就是按「当日新增互动」降序的榜序
    rank,
    title,
    url: safeHttpUrl(item.photoJumpUrl),
    // 当日新增互动量原文（`"26w+"` 这类）。上游字段名 addInteractiveount 少了个 c，
    // 是它自己的拼写，不要"顺手修正"成 addInteractiveCount，那样就取不到值了。
    hotLabel: text(stats?.addInteractiveount, 32),
    publishedAt: text(item.publicTime, 32),
    ...(author ? { author } : {}),
    ...(excerpt ? { excerpt } : {}),
  };
  // coverUrl / userHeadUrl / userJumpUrl / fans 刻意不取：图片 CDN 链接对选题没用，
  // 取了还得给 next/image 开外域白名单，白添一个对外面。
}

export interface XhsRankFetchOptions extends RedfoxRequestOptions {
  category?: string;
}

/**
 * 抓指定日期的小红书日榜。**空榜返回 null**，不返回空快照——
 * 空快照一旦落库会被 `(platform, captured_date)` 唯一键焊死在那天，再也补不回来。
 */
export async function fetchXiaohongshuRankSnapshot(
  rankDate: string,
  options: XhsRankFetchOptions = {},
): Promise<HotSnapshot | null> {
  if (!isYmd(rankDate)) {
    throw new Error(`rankDate 必须是 YYYY-MM-DD：${rankDate}`);
  }
  const raw = await getRedfoxArray(
    ENDPOINT,
    {
      rankDate,
      category: options.category ?? XHS_RANK_DEFAULT_CATEGORY,
    },
    options,
  );
  const items = raw
    .slice(0, MAX_ITEMS)
    .map((entry, i) => normalizeItem(entry, i + 1))
    .filter((entry): entry is HotItem => entry !== null);
  if (items.length === 0) return null;

  return {
    platform: "xiaohongshu",
    // 键用**上游的 rankDate**，不是抓取日。滞后从 1 天漂到 2 天时，
    // 按抓取日做键会把同一份数据写成连续两天，「连续在榜天数」就假了。
    capturedDate: rankDate,
    source: SOURCE,
    items,
    fetchedAt: (options.now ?? new Date()).toISOString(),
  };
}
