import { type CharBudget, createCharBudget } from "@/lib/search/budget";

import {
  isSnapshotCurrent,
  loadHotSnapshots,
  type HotSnapshotReader,
} from "./snapshots";
import { buildCrossPlatformTopics, readTitleHistory } from "./trends";
import {
  HOT_PLATFORMS,
  hotPlatformLabel,
  type HotPlatform,
  type HotSnapshot,
} from "./types";

/**
 * 组装「给模型 / 给面板看的热榜」。
 *
 * 两条纪律：
 * 1. **数据新鲜度必须随数据一起交付**。热榜的价值全在时效，把一份两天前的榜当成
 *    「今天的热点」喂给模型，它会理直气壮地写出过时选题。所以每个榜都带自己的数据日期，
 *    并在 `coverage` 里把滞后与缺失说清楚——宁可让模型看到「这是昨天的」，
 *    也不能让它以为是今天的。
 * 2. **不造合成分数**（见 trends.ts）。这里只搬事实：名次、在榜平台数、连续在榜天数。
 */

const DEFAULT_TOP_N = 20;
const MAX_TOP_N = 50;
/** 连续在榜天数的回看窗口 */
const HISTORY_LOOKBACK_DAYS = 7;

export interface HotTopicsQuery {
  /** 只看这些平台；空/未给 = 全部 */
  platforms?: HotPlatform[];
  /** 每个平台取前 N 条，默认 20，上限 50 */
  topN?: number;
}

export interface HotBoard {
  platform: HotPlatform;
  label: string;
  /** 该榜数据所属日期（不是抓取日期） */
  dataDate: string;
  /** 数据是否已是该源能给的最新一天 */
  current: boolean;
  items: Array<{
    rank: number;
    title: string;
    url: string;
    /** 上游热度原文，含单位；跨平台不可比 */
    hot: string;
    author?: string;
    excerpt?: string;
  }>;
}

export interface HotTopicsResult {
  today: string;
  /** 数据覆盖与时效说明，务必如实转述给用户 */
  coverage: string;
  boards: HotBoard[];
  /** 跨平台同时在榜的话题（最硬的「真热」信号） */
  crossPlatformTopics: ReturnType<typeof buildCrossPlatformTopics>;
}

export interface QueryHotTopicsOptions {
  reader: HotSnapshotReader;
  budget?: CharBudget;
  signal?: AbortSignal;
  now?: Date;
  /** 库里空时是否同步抓一次（用户在等的路径给 true） */
  allowSyncFetch?: boolean;
  /**
   * 把后台补抓任务交给运行时执行。路由层应传 `next/server` 的 `after`——
   * 否则响应一返回这个 promise 可能被连带回收，stale-while-revalidate 的
   * 「后台补」那一半就是空的。
   */
  scheduleBackground?: (task: Promise<void>) => void;
}

function buildCoverage(
  boards: HotBoard[],
  today: string,
  missing: HotPlatform[],
  clipped: boolean,
): string {
  const parts: string[] = [];
  if (boards.length === 0) {
    return (
      `今天是 ${today}，但热榜快照库里暂无任何数据（可能是首次运行、上游不可用，` +
      "或未配置抓取所需的服务端密钥)。请如实告知用户暂时拿不到热榜，不要凭记忆编造榜单。"
    );
  }
  const outdated = boards.filter((b) => !b.current);
  parts.push(
    `今天是 ${today}（Asia/Shanghai）。各榜数据日期：` +
      boards.map((b) => `${b.label} ${b.dataDate}`).join("、") +
      "。",
  );
  if (outdated.length > 0) {
    parts.push(
      "其中 " +
        outdated.map((b) => `${b.label}（${b.dataDate}）`).join("、") +
        " 不是最新一天的数据，引用时必须说明是哪天的，不要说成「今天的热榜」。",
    );
  }
  if (missing.length > 0) {
    parts.push(
      "以下平台本次没有数据：" +
        missing.map((p) => hotPlatformLabel(p)).join("、") +
        "。不要推测它们的榜单内容。",
    );
  }
  parts.push(
    "小红书日榜上游有滞后（通常 1 天，会漂动），它的数据日期天然落后于实时榜。",
  );
  if (clipped) {
    parts.push("受本次上下文预算限制，部分榜单条目已截断，未列出的不代表不存在。");
  }
  parts.push(
    "热度数值是上游原文、跨平台单位不统一（如「7904888」与「98 万热度」），" +
      "**不要拿来跨平台比较或加总**；可比的只有名次。",
  );
  return parts.join("");
}

/**
 * 查询热榜。
 *
 * 契约与 `loadHotSnapshots` 一致：**不因上游或库故障抛错**，最坏返回空榜 + 说明。
 * 热榜是锦上添花的能力，绝不允许它让主流程失败。
 */
export async function queryHotTopics(
  input: HotTopicsQuery,
  options: QueryHotTopicsOptions,
): Promise<HotTopicsResult> {
  const topN = Math.min(
    Math.max(Math.floor(input.topN ?? DEFAULT_TOP_N), 1),
    MAX_TOP_N,
  );
  const wanted = new Set(input.platforms ?? []);
  const budget = options.budget ?? createCharBudget();

  const loaded = await loadHotSnapshots({
    reader: options.reader,
    now: options.now,
    signal: options.signal,
    ...(options.allowSyncFetch ? { allowSyncFetch: true } : {}),
  });
  if (loaded.pendingRefresh) {
    if (options.scheduleBackground) options.scheduleBackground(loaded.pendingRefresh);
    else void loaded.pendingRefresh; // refreshGroup 内部已吞掉一切异常，不会变成 unhandled rejection
  }

  const selected = loaded.snapshots.filter(
    (s) => wanted.size === 0 || wanted.has(s.platform),
  );

  // 跨平台话题从**完整**快照算（体量小、价值最高），不参与下面的预算裁剪
  let history: Awaited<ReturnType<typeof readTitleHistory>> | undefined;
  try {
    history = await readTitleHistory(options.reader, HISTORY_LOOKBACK_DAYS);
  } catch {
    // 历史读不到（如 migration 未应用）就不给连续在榜天数，其余照常返回
    history = undefined;
  }
  const allTopics = buildCrossPlatformTopics({
    snapshots: selected,
    ...(history ? { history } : {}),
  });

  // 平台顺序固定按 HOT_PLATFORMS，跟 UI 一致；缺的平台如实列出
  const order = new Map(HOT_PLATFORMS.map((p, i) => [p.id, i]));
  const ordered = [...selected].sort(
    (a, b) => (order.get(a.platform) ?? 99) - (order.get(b.platform) ?? 99),
  );
  const missing = HOT_PLATFORMS.map((p) => p.id).filter(
    (id) =>
      (wanted.size === 0 || wanted.has(id)) &&
      !ordered.some((s) => s.platform === id),
  );

  // 预算分两段各自计入，顺序即优先级：跨平台话题在前（条数有上限、体量小、
  // 对选题价值最高），榜单条目在后。
  //
  // 两个刻意的决定：
  // - **跨平台话题也从池子里扣**。它同样是外部标题，早先版本把它塞进不参与
  //   `fitItems` 的 base 里，等于这部分外部文本完全不记账——正是请求级预算要堵的漏。
  // - **只计外部内容**（标题/摘要），`coverage`、`today` 这些我们自己写的说明不占额度：
  //   这个池子的语义是「不可信外部数据的上下文占用」，把自家散文算进去会让数字失去意义。
  const crossPlatformTopics = budget.fitItems(allTopics, (items) =>
    JSON.stringify(items),
  );
  // 按名次**交错**成一条候选流：预算不够时各平台一起丢榜尾，
  // 而不是靠后的平台一条都拿不到。
  const flattened = flattenByRank(ordered, topN);
  const kept = budget.fitItems(flattened, (items) =>
    JSON.stringify(groupIntoBoards(items, loaded.today)),
  );
  const boards = groupIntoBoards(kept, loaded.today);

  return {
    today: loaded.today,
    crossPlatformTopics,
    boards,
    coverage: buildCoverage(
      boards,
      loaded.today,
      missing,
      kept.length < flattened.length,
    ),
  };
}

interface FlatEntry {
  snapshot: HotSnapshot;
  item: HotSnapshot["items"][number];
}

/** 各平台前 topN 条按名次交错：先所有平台的第 1 名，再第 2 名…… */
function flattenByRank(
  snapshots: readonly HotSnapshot[],
  topN: number,
): FlatEntry[] {
  const perPlatform = snapshots.map((snapshot) => ({
    snapshot,
    items: [...snapshot.items]
      .sort((a, b) => a.rank - b.rank)
      .slice(0, topN),
  }));
  const out: FlatEntry[] = [];
  for (let i = 0; i < topN; i++) {
    for (const { snapshot, items } of perPlatform) {
      const item = items[i];
      if (item) out.push({ snapshot, item });
    }
  }
  return out;
}

function groupIntoBoards(entries: FlatEntry[], today: string): HotBoard[] {
  const boards = new Map<HotPlatform, HotBoard>();
  for (const { snapshot, item } of entries) {
    let board = boards.get(snapshot.platform);
    if (!board) {
      board = {
        platform: snapshot.platform,
        label: hotPlatformLabel(snapshot.platform),
        dataDate: snapshot.capturedDate,
        current: isSnapshotCurrent(snapshot, today),
        items: [],
      };
      boards.set(snapshot.platform, board);
    }
    board.items.push({
      rank: item.rank,
      title: item.title,
      url: item.url,
      hot: item.hotLabel,
      ...(item.author ? { author: item.author } : {}),
      ...(item.excerpt ? { excerpt: item.excerpt } : {}),
    });
  }
  for (const board of boards.values()) {
    board.items.sort((a, b) => a.rank - b.rank);
  }
  return [...boards.values()];
}
