import { shanghaiDate, shiftYmd } from "@/lib/hot/date";
import type { HotItem, HotPlatform, HotSnapshot } from "@/lib/hot/types";

import {
  asRecord,
  postRedfox,
  type RedfoxRequestOptions,
  safeHttpUrl,
  text,
} from "./redfox-common";

/**
 * 实时热点榜（Redfox `hotSpot/getListByPlatformWithKeyword`）。
 *
 * 一次调用拿全 7 个平台各 50 条，`platforms`/`keywords` 传空数组即全量——
 * 所以「刷新全站热榜」是**一次**外部请求，不是 7 次。
 *
 * 上游返回形如 `{ bdList: [...], bzList: [...], ... }`，条目
 * `{ index, title, url, hotCount, gmtCreate }`（实探 2026-07-27）。
 * 注意 **小红书不在这个端点里**（见 `redfox-xhs-rank.ts`）。
 */

const ENDPOINT = "hotSpot/getListByPlatformWithKeyword";
const SOURCE = ENDPOINT;

/** 上游的列表字段名 → 我们的平台代号 */
const LIST_KEY_TO_PLATFORM: Readonly<Record<string, HotPlatform>> = {
  bdList: "baidu",
  bzList: "bilibili",
  dyList: "douyin",
  ksList: "kuaishou",
  ttList: "toutiao",
  wbList: "weibo",
  zhList: "zhihu",
};

const MAX_TITLE_CHARS = 120;
const MAX_HOT_LABEL_CHARS = 32;
/** 上游固定每平台 50 条 */
const MAX_ITEMS_PER_PLATFORM = 50;

function normalizeItem(value: unknown, fallbackRank: number): HotItem | null {
  const item = asRecord(value);
  if (!item) return null;
  const title = text(item.title, MAX_TITLE_CHARS);
  if (!title) return null;
  // rank 取上游 index：实探 7 个平台的 index 都稳定 1..50，而 hotCount 在
  // B站/头条/微博并非降序——从热度推名次会把榜序算错。index 缺失才回落数组序。
  const rawRank = Number(item.index);
  const rank =
    Number.isFinite(rawRank) && rawRank > 0 ? Math.floor(rawRank) : fallbackRank;
  return {
    rank,
    title,
    url: safeHttpUrl(item.url),
    hotLabel: text(item.hotCount, MAX_HOT_LABEL_CHARS),
    publishedAt: text(item.gmtCreate, 32),
  };
}

export interface HotSpotFetchOptions extends RedfoxRequestOptions {
  /** 覆盖快照日期（测试用）；默认取 now 的 Asia/Shanghai 日历日 */
  capturedDate?: string;
}

/**
 * 抓一次实时热点榜，产出 7 个平台的快照。
 *
 * 只返回**非空**的平台：上游偶发某个 list 为空时，落一条空快照会被
 * `(platform, captured_date)` 唯一键 + `on conflict do nothing` 焊死在当天，
 * 之后再也补不回来。空的直接不产出，留给下次刷新。
 */
export async function fetchHotSpotSnapshots(
  options: HotSpotFetchOptions = {},
): Promise<HotSnapshot[]> {
  const now = options.now ?? new Date();
  const capturedDate = options.capturedDate ?? shanghaiDate(now);
  const fetchedAt = now.toISOString();

  const data = await postRedfox(
    ENDPOINT,
    {
      platforms: [],
      keywords: [],
      // 取「昨天 0 点 ~ 今天 23:59:59」这个 48h 窗口：榜单条目的 gmtCreate 会散落在
      // 前一天，窗口卡太窄会漏掉仍在榜但入榜较早的条目。
      startDate: `${shiftYmd(capturedDate, -1)} 00:00:00`,
      endDate: `${capturedDate} 23:59:59`,
    },
    options,
  );

  const snapshots: HotSnapshot[] = [];
  for (const [listKey, platform] of Object.entries(LIST_KEY_TO_PLATFORM)) {
    const raw = data[listKey];
    if (!Array.isArray(raw)) continue;
    const items = raw
      .slice(0, MAX_ITEMS_PER_PLATFORM)
      .map((entry, i) => normalizeItem(entry, i + 1))
      .filter((entry): entry is HotItem => entry !== null);
    if (items.length === 0) continue;
    snapshots.push({ platform, capturedDate, source: SOURCE, items, fetchedAt });
  }
  return snapshots;
}
