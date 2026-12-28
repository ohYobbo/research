/**
 * 热榜快照的领域类型与平台登记表。
 *
 * 一条设计红线：**不把上游热度折算成统一数字**。实探发现同一次调用里，百度给
 * `"7904888"`、知乎给 `"98 万热度"`、小红书给 `"20w+"`——单位、口径、是否封顶各不相同。
 * 折算成 number 会造出一个看起来可比、实际不可比的数，正是计划里「不造合成分数」要防的东西。
 * 所以热度一律按上游原文当**标签**存，跨平台唯一可比的信号是**排名**。
 */

export type HotPlatform =
  | "baidu"
  | "bilibili"
  | "douyin"
  | "kuaishou"
  | "toutiao"
  | "weibo"
  | "zhihu"
  | "xiaohongshu";

export interface HotPlatformMeta {
  id: HotPlatform;
  /** 中文名，UI 与给模型的文本都用它 */
  label: string;
  /** 上游端点，落库时写进 source 便于溯源 */
  source: string;
}

/** 前 7 个来自 `hotSpot` 的一次调用；小红书来自独立的日榜端点（有滞后） */
export const HOT_PLATFORMS: readonly HotPlatformMeta[] = [
  { id: "weibo", label: "微博", source: "hotSpot/getListByPlatformWithKeyword" },
  { id: "zhihu", label: "知乎", source: "hotSpot/getListByPlatformWithKeyword" },
  { id: "douyin", label: "抖音", source: "hotSpot/getListByPlatformWithKeyword" },
  { id: "bilibili", label: "B站", source: "hotSpot/getListByPlatformWithKeyword" },
  { id: "baidu", label: "百度", source: "hotSpot/getListByPlatformWithKeyword" },
  { id: "toutiao", label: "头条", source: "hotSpot/getListByPlatformWithKeyword" },
  { id: "kuaishou", label: "快手", source: "hotSpot/getListByPlatformWithKeyword" },
  {
    id: "xiaohongshu",
    label: "小红书",
    source: "cozeSkill/getXhsCozeSkillDataOne",
  },
];

const PLATFORM_BY_ID = new Map(HOT_PLATFORMS.map((p) => [p.id, p]));

export function isHotPlatform(value: unknown): value is HotPlatform {
  return typeof value === "string" && PLATFORM_BY_ID.has(value as HotPlatform);
}

export function hotPlatformLabel(id: HotPlatform): string {
  return PLATFORM_BY_ID.get(id)?.label ?? id;
}

export interface HotItem {
  /** 榜单名次，**取上游的 index 字段**（实探：index 稳定 1..50，热度值并不降序，不能从热度推名次） */
  rank: number;
  title: string;
  /** 已过 safeHttpUrl，非 http(s) 一律空串 */
  url: string;
  /** 上游热度原文，含单位（`"7904888"` / `"98 万热度"` / `"20w+"`），刻意不折算 */
  hotLabel: string;
  /** 上游时间原文 */
  publishedAt: string;
  /** 仅小红书日榜有 */
  author?: string;
  /** 仅小红书日榜有：笔记正文摘要（已截断） */
  excerpt?: string;
}

export interface HotSnapshot {
  platform: HotPlatform;
  /** 快照数据**所属**的日期 YYYY-MM-DD（Asia/Shanghai），不是抓取日期 */
  capturedDate: string;
  source: string;
  items: HotItem[];
  /** 实际抓取时刻（ISO），用于判 stale */
  fetchedAt: string;
}
