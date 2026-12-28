import { asRecord } from "@/lib/search/redfox-common";

import { daysBetween, isYmd } from "./date";
import {
  hotPlatformLabel,
  isHotPlatform,
  type HotPlatform,
  type HotSnapshot,
} from "./types";
import type { HotSnapshotReader } from "./snapshots";

/**
 * 趋势计算：**只输出原始事实，不造合成分数**。
 *
 * 这条约束来自计划的对抗评审——参考项目 insprira 用一个「热度强度公式」把排名、
 * 平台数、增长率加权成一个分，那些权重是没有任何验证的魔法数字。一个 0-100 的分
 * 会让人（和模型）以为 78 分的选题比 71 分的更值得写，而这个结论根本没有依据支撑。
 *
 * 所以这里只给三样能直接观察到的事实，让人自己判断：
 * - **最好排名**：跨平台取最靠前的名次（同一话题在不同平台名次不同）；
 * - **在榜平台数**：几个平台同时在讨论（跨平台同现是最硬的「真热」信号）；
 * - **连续在榜天数**：连着几天还在榜（区分「爆一天就没」和「持续发酵」）。
 *
 * 三者都不加权、不合成，输出时各自成列。
 */

/**
 * 要剥掉的包裹符号与标点。
 *
 * **全部写成 \u 码点，不写字面量**：中文弯引号这类字符在编辑/复制/heredoc 之间
 * 有被静默替换成 ASCII 直引号的可能（写这段时就踩了一次——`“` 变成 `"`，
 * 于是 U+201C 压根没进字符类，`“三个有利于”` 归一化不掉）。码点写法没有这个风险。
 */
const TITLE_PUNCTUATION_RE = new RegExp(
  "[" +
    "#\\[\\]()!?.,;:~_|'\"\\-" + // ASCII
    "\\u3010\\u3011" + // 【】
    "\\uFF08\\uFF09" + // （）
    "\\u300C\\u300D\\u300E\\u300F" + // 「」『』
    "\\u300A\\u300B" + // 《》
    "\\u201C\\u201D\\u2018\\u2019" + // “”‘’
    "\\u3001\\u3002" + // 、。
    "\\uFF01\\uFF0C\\uFF1A\\uFF1B\\uFF1F\\uFF5E" + // ！，：；？～
    "\\u2013\\u2014" + // – —
    "]",
  "g",
);

/** 标题归一化：跨平台同一话题的写法有细微差别，用于同现判定与连续在榜比对 */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[\s　]+/g, "")
    .replace(TITLE_PUNCTUATION_RE, "");
}

export interface CrossPlatformTopic {
  /** 展示用标题：取在榜平台里名次最好的那条的原文 */
  title: string;
  /** 出现该话题的平台（按名次好→差） */
  platforms: Array<{ platform: HotPlatform; label: string; rank: number }>;
  /** 跨平台最好名次 */
  bestRank: number;
  /** 在榜平台数 */
  platformCount: number;
  /**
   * 连续在榜天数（含最新一天），取各在榜平台里最长的那个；未提供历史时为 1。
   * 中间缺一天的快照按「断了」处理——宁可少报也不虚报。
   */
  daysOnBoard: number;
  /** 该话题在最好名次那个平台上的链接（可能为空串） */
  url: string;
}

/** `hot_snapshot_titles` RPC 的一行 */
export interface TitleHistoryRow {
  platform: HotPlatform;
  capturedDate: string;
  /** 归一化后的标题集合 */
  titles: Set<string>;
}

/**
 * 读回看窗口内的标题清单，供连续在榜天数计算。
 * 只投影标题（RPC 里做的），不把 items 整包拉回来。
 */
export async function readTitleHistory(
  reader: HotSnapshotReader,
  lookbackDays: number,
): Promise<TitleHistoryRow[]> {
  const { data, error } = await reader.rpc("hot_snapshot_titles", {
    lookback_days: lookbackDays,
  });
  if (error) {
    const message =
      asRecord(error)?.message ?? (typeof error === "string" ? error : "未知错误");
    throw new Error(`读取热榜历史失败：${String(message)}`);
  }
  if (!Array.isArray(data)) return [];
  const rows: TitleHistoryRow[] = [];
  for (const entry of data) {
    const row = asRecord(entry);
    if (!row || !isHotPlatform(row.platform)) continue;
    const capturedDate =
      typeof row.captured_date === "string" ? row.captured_date.slice(0, 10) : "";
    if (!isYmd(capturedDate)) continue;
    const titles = Array.isArray(row.titles)
      ? row.titles.filter((t): t is string => typeof t === "string")
      : [];
    rows.push({
      platform: row.platform,
      capturedDate,
      titles: new Set(titles.map(normalizeTitle).filter(Boolean)),
    });
  }
  return rows;
}

/** 平台 → 数据日期（新→旧）→ 该日归一化标题集合 */
type HistoryIndex = Map<HotPlatform, Array<[string, Set<string>]>>;

function indexHistory(history: readonly TitleHistoryRow[]): HistoryIndex {
  const index: HistoryIndex = new Map();
  for (const row of history) {
    const rows = index.get(row.platform) ?? [];
    rows.push([row.capturedDate, row.titles]);
    index.set(row.platform, rows);
  }
  for (const rows of index.values()) {
    rows.sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0));
  }
  return index;
}

/**
 * 某话题在某平台上连续在榜多少天（从 `latestDate` 往前数，一断即停）。
 *
 * 「连续」按**数据日期**逐日回溯：中间缺一天（那天压根没抓到）也算断。宁可少报也不虚报——
 * 把「抓取漏了一天」当成「仍在榜」会让连续天数虚高，而这个数是要给人做判断的。
 */
function consecutiveDaysOnPlatform(
  index: HistoryIndex,
  platform: HotPlatform,
  normalized: string,
  latestDate: string,
): number {
  const rows = index.get(platform);
  if (!rows) return 0;
  let days = 0;
  for (const [date, titles] of rows) {
    const gap = daysBetween(latestDate, date);
    if (gap < 0) continue; // 比最新一天还新，跳过
    if (gap !== days) break; // 日期不连续 → 断了
    if (!titles.has(normalized)) break;
    days++;
  }
  return days;
}

export interface BuildTrendsOptions {
  /** 每平台最新一条快照 */
  snapshots: readonly HotSnapshot[];
  /** 回看窗口内的标题历史；不传则连续在榜天数一律为 1（只有当天数据） */
  history?: TitleHistoryRow[];
  /** 只统计每个平台前 N 名（榜尾噪音大，跨平台同现的意义也弱） */
  topN?: number;
  /** 至少在几个平台同现才算「跨平台话题」 */
  minPlatforms?: number;
  /** 返回条数上限 */
  limit?: number;
}

const DEFAULT_TOP_N = 30;
const DEFAULT_MIN_PLATFORMS = 2;
const DEFAULT_LIMIT = 20;

/**
 * 找跨平台同时在榜的话题。
 *
 * 排序依据是「在榜平台数降序 → 最好名次升序」，两者都是原始事实；
 * 刻意**不**把它们合成一个分再排。
 */
export function buildCrossPlatformTopics(
  options: BuildTrendsOptions,
): CrossPlatformTopic[] {
  const topN = options.topN ?? DEFAULT_TOP_N;
  const minPlatforms = options.minPlatforms ?? DEFAULT_MIN_PLATFORMS;
  const limit = options.limit ?? DEFAULT_LIMIT;

  interface Acc {
    title: string;
    url: string;
    bestRank: number;
    bestPlatform: HotPlatform;
    hits: Map<HotPlatform, number>;
  }
  const buckets = new Map<string, Acc>();

  for (const snapshot of options.snapshots) {
    for (const item of snapshot.items) {
      if (item.rank > topN) continue;
      const key = normalizeTitle(item.title);
      if (!key) continue;
      const acc = buckets.get(key);
      if (!acc) {
        buckets.set(key, {
          title: item.title,
          url: item.url,
          bestRank: item.rank,
          bestPlatform: snapshot.platform,
          hits: new Map([[snapshot.platform, item.rank]]),
        });
        continue;
      }
      // 同平台重复出现只保留更好的名次
      const prev = acc.hits.get(snapshot.platform);
      if (prev === undefined || item.rank < prev) {
        acc.hits.set(snapshot.platform, item.rank);
      }
      if (item.rank < acc.bestRank) {
        acc.bestRank = item.rank;
        acc.bestPlatform = snapshot.platform;
        acc.title = item.title;
        acc.url = item.url;
      }
    }
  }

  const latestByPlatform = new Map(
    options.snapshots.map((s) => [s.platform, s.capturedDate]),
  );
  const historyIndex = options.history ? indexHistory(options.history) : null;

  const topics: CrossPlatformTopic[] = [];
  for (const [key, acc] of buckets) {
    if (acc.hits.size < minPlatforms) continue;
    const platforms = [...acc.hits]
      .map(([platform, rank]) => ({
        platform,
        label: hotPlatformLabel(platform),
        rank,
      }))
      .sort((a, b) => a.rank - b.rank);
    // 取各在榜平台里最长的连续天数：话题层面问的是「这事持续了几天」，
    // 只看某一个平台会因为那个平台今天才上榜而低报。
    let daysOnBoard = 1;
    if (historyIndex) {
      for (const platform of acc.hits.keys()) {
        const latestDate = latestByPlatform.get(platform);
        if (!latestDate) continue;
        daysOnBoard = Math.max(
          daysOnBoard,
          consecutiveDaysOnPlatform(historyIndex, platform, key, latestDate),
        );
      }
    }
    topics.push({
      title: acc.title,
      platforms,
      bestRank: acc.bestRank,
      platformCount: acc.hits.size,
      daysOnBoard,
      url: acc.url,
    });
  }

  return topics
    .sort(
      (a, b) =>
        b.platformCount - a.platformCount ||
        a.bestRank - b.bestRank ||
        a.title.localeCompare(b.title),
    )
    .slice(0, limit);
}
