import type { Firestore } from "firebase-admin/firestore";
import { fetchHotSpotSnapshots } from "@/lib/search/redfox-hotspot";
import { fetchXiaohongshuRankSnapshot } from "@/lib/search/redfox-xhs-rank";
import { asRecord, safeHttpUrl, text } from "@/lib/search/redfox-common";
import { getAdminDb } from "@/lib/firebase/admin";

import { daysBetween, isYmd, shanghaiDate, shiftYmd } from "./date";
import {
  HOT_PLATFORMS,
  isHotPlatform,
  type HotItem,
  type HotPlatform,
  type HotSnapshot,
} from "./types";

/**
 * 热榜快照的读写层：惰性抓取 + 落库去重 + stale-while-revalidate。
 *
 * 唯一键由确定性文档 ID `{platform}_{capturedDate}` + Firestore `create()`（已存在不覆盖）保障。
 */

/** 最小化的 rpc 面，便于测试注入 */
export interface HotSnapshotReader {
  rpc(
    fn: string,
    args?: Record<string, unknown>,
  ): Promise<{ data: unknown; error: unknown }>;
}

/** 基于 Firestore Admin 的 HotSnapshotReader 实现（供 /api/hot、/api/hot/refresh 与 chat 工具共用） */
export function createFirestoreHotReader(
  db: Firestore = getAdminDb(),
): HotSnapshotReader {
  return {
    rpc: async (fn, args) => {
      try {
        if (fn === "hot_snapshots_latest") {
          const snaps = await Promise.all(
            HOT_PLATFORMS.map((platform) =>
              db
                .collection("hot_snapshots")
                .where("platform", "==", platform)
                .orderBy("capturedDate", "desc")
                .limit(1)
                .get(),
            ),
          );
          const rows = snaps.flatMap((snap) =>
            snap.docs.map((doc) => {
              const d = doc.data();
              return {
                platform: d.platform,
                captured_date: d.capturedDate,
                source: d.source,
                items: d.items,
                item_count: d.itemCount,
                fetched_at: d.fetchedAt,
              };
            }),
          );
          return { data: rows, error: null };
        }

        if (fn === "hot_snapshot_titles") {
          const rawDays = Number(args?.lookback_days ?? 7);
          const days = Math.min(
            Math.max(Number.isFinite(rawDays) ? Math.floor(rawDays) : 7, 1),
            30,
          );
          const cutoff = shiftYmd(shanghaiDate(new Date()), -days);
          const snap = await db
            .collection("hot_snapshots")
            .where("capturedDate", ">=", cutoff)
            .orderBy("capturedDate", "desc")
            .select("platform", "capturedDate", "titles")
            .get();
          const rows = snap.docs.map((doc) => {
            const d = doc.data();
            return {
              platform: d.platform,
              captured_date: d.capturedDate,
              titles: Array.isArray(d.titles) ? d.titles : [],
            };
          });
          return { data: rows, error: null };
        }

        return { data: null, error: { message: `未知的热榜查询：${fn}` } };
      } catch (e) {
        return {
          data: null,
          error: { message: e instanceof Error ? e.message : String(e) },
        };
      }
    },
  };
}

/** 数据源分组：一次刷新对应一组平台 */
export type HotSourceGroup = "hotspot" | "xhs";

export const HOT_SOURCE_GROUPS: readonly HotSourceGroup[] = ["hotspot", "xhs"];

function groupOf(platform: HotPlatform): HotSourceGroup {
  return platform === "xiaohongshu" ? "xhs" : "hotspot";
}

const EXPECTED_LAG_DAYS: Record<HotSourceGroup, number> = {
  hotspot: 0,
  xhs: 1,
};

function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function xhsLookbackDays(): number {
  return Math.min(envInt("HOT_XHS_LOOKBACK_DAYS", 4), 14);
}

function refreshCooldownMs(): number {
  return envInt("HOT_REFRESH_COOLDOWN_MINUTES", 30) * 60_000;
}

function syncBudgetMs(): number {
  return envInt("HOT_SYNC_FETCH_BUDGET_MS", 10_000);
}

function backgroundBudgetMs(): number {
  return envInt("HOT_BACKGROUND_FETCH_BUDGET_MS", 40_000);
}

const PER_REQUEST_TIMEOUT_MS = 8_000;

const inFlight = new Map<HotSourceGroup, Promise<HotSnapshot[]>>();
const lastAttemptAt = new Map<HotSourceGroup, number>();

/** 测试用：清掉进程内的 in-flight 与冷却状态 */
export function resetHotRefreshStateForTest(): void {
  inFlight.clear();
  lastAttemptAt.clear();
}

function isAlreadyExistsError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as { code?: unknown }).code;
  if (code === 6 || code === "already-exists" || code === "ALREADY_EXISTS") {
    return true;
  }
  const msg = (err as { message?: unknown }).message;
  return typeof msg === "string" && /already exists/i.test(msg);
}

// ── 落库 ────────────────────────────────────────────────────────────────────

/**
 * 写快照：仅服务端通过 Firestore Admin 写入（firestore.rules 禁止客户端写 hot_snapshots）。
 * 使用确定性 ID `{platform}_{capturedDate}` + `create()` 实现 `ON CONFLICT DO NOTHING`。
 */
export async function persistHotSnapshots(
  snapshots: readonly HotSnapshot[],
  db: Firestore = getAdminDb(),
): Promise<number> {
  const valid = snapshots.filter((s) => s.items.length > 0);
  if (valid.length === 0) return 0;

  const col = db.collection("hot_snapshots");
  let written = 0;
  for (const s of valid) {
    const docId = `${s.platform}_${s.capturedDate}`;
    try {
      await col.doc(docId).create({
        platform: s.platform,
        capturedDate: s.capturedDate,
        source: s.source,
        items: s.items,
        titles: s.items.map((i) => i.title),
        itemCount: s.items.length,
        fetchedAt: s.fetchedAt,
      });
      written++;
    } catch (err) {
      if (isAlreadyExistsError(err)) {
        // ON CONFLICT DO NOTHING：同一天同一平台已有快照则保留不覆盖
        continue;
      }
      const message = err instanceof Error ? err.message : "未知错误";
      throw new Error(`热榜快照落库失败：${message}`);
    }
  }
  return written;
}

// ── 读取 ────────────────────────────────────────────────────────────────────

const MAX_TITLE_CHARS = 120;
const MAX_EXCERPT_CHARS = 200;

/**
 * 库里读出的条目仍要做结构校验：这些文本入库时是平台 UGC，且行数据可能来自旧版本
 * 代码写的形状。**注意本函数不做消毒**——消毒与数据围栏在「进模型上下文」那一步做
 * （见 data-tools 注册表的 untrusted 分支），存的是原文。
 */
function rowToItem(value: unknown): HotItem | null {
  const item = asRecord(value);
  if (!item) return null;
  const title = text(item.title, MAX_TITLE_CHARS);
  if (!title) return null;
  const rawRank = Number(item.rank);
  const author = text(item.author, 60);
  const excerpt = text(item.excerpt, MAX_EXCERPT_CHARS);
  return {
    rank: Number.isFinite(rawRank) && rawRank > 0 ? Math.floor(rawRank) : 0,
    title,
    url: safeHttpUrl(item.url),
    hotLabel: text(item.hotLabel, 32),
    publishedAt: text(item.publishedAt, 32),
    ...(author ? { author } : {}),
    ...(excerpt ? { excerpt } : {}),
  };
}

function rowToSnapshot(value: unknown): HotSnapshot | null {
  const row = asRecord(value);
  if (!row) return null;
  const platform = row.platform;
  if (!isHotPlatform(platform)) return null;
  const capturedDate = typeof row.captured_date === "string"
    ? row.captured_date.slice(0, 10)
    : "";
  if (!isYmd(capturedDate)) return null;
  const items = Array.isArray(row.items)
    ? row.items.map(rowToItem).filter((i): i is HotItem => i !== null)
    : [];
  if (items.length === 0) return null;
  return {
    platform,
    capturedDate,
    source: text(row.source, 120),
    items,
    fetchedAt: text(row.fetched_at, 40),
  };
}

/** 读每平台最新一条快照（走 `hot_snapshots_latest` RPC，一次往返、恰好每平台一行） */
export async function readLatestSnapshots(
  reader: HotSnapshotReader,
): Promise<HotSnapshot[]> {
  const { data, error } = await reader.rpc("hot_snapshots_latest");
  if (error) {
    const message =
      asRecord(error)?.message ?? (typeof error === "string" ? error : "未知错误");
    throw new Error(`读取热榜快照失败：${String(message)}`);
  }
  if (!Array.isArray(data)) return [];
  return data
    .map(rowToSnapshot)
    .filter((s): s is HotSnapshot => s !== null);
}

// ── 抓取 ────────────────────────────────────────────────────────────────────

interface FetchContext {
  now: Date;
  signal?: AbortSignal;
  /** 本次抓取的总时间预算（覆盖可能的多次尝试） */
  budgetMs: number;
}

/** 剩余预算内的单次请求超时；返回 0 表示预算已耗尽，不该再发请求 */
function nextTimeout(startedAt: number, budgetMs: number): number {
  const remaining = budgetMs - (Date.now() - startedAt);
  return remaining <= 0 ? 0 : Math.min(PER_REQUEST_TIMEOUT_MS, remaining);
}

async function fetchHotSpotGroup(ctx: FetchContext): Promise<HotSnapshot[]> {
  const timeoutMs = nextTimeout(Date.now(), ctx.budgetMs);
  if (timeoutMs === 0) return [];
  return fetchHotSpotSnapshots({
    now: ctx.now,
    signal: ctx.signal,
    timeoutMs,
  });
}

/**
 * 小红书日榜：从 D-1 往前找第一个有数据的日期。
 * 不写死滞后天数——实测今天是 D-1、计划原文写的是 D-2，说明它会漂；
 * 逐日往前试是唯一对滞后漂动免疫的做法。总预算耗尽即停。
 */
async function fetchXhsGroup(ctx: FetchContext): Promise<HotSnapshot[]> {
  const startedAt = Date.now();
  const today = shanghaiDate(ctx.now);
  const lookback = xhsLookbackDays();
  for (let back = EXPECTED_LAG_DAYS.xhs; back <= lookback; back++) {
    const timeoutMs = nextTimeout(startedAt, ctx.budgetMs);
    if (timeoutMs === 0) break;
    const snapshot = await fetchXiaohongshuRankSnapshot(shiftYmd(today, -back), {
      now: ctx.now,
      signal: ctx.signal,
      timeoutMs,
    });
    if (snapshot) return [snapshot];
  }
  return [];
}

async function fetchGroup(
  group: HotSourceGroup,
  ctx: FetchContext,
): Promise<HotSnapshot[]> {
  return group === "hotspot" ? fetchHotSpotGroup(ctx) : fetchXhsGroup(ctx);
}

/**
 * 抓一组并落库，带 in-flight 去重与冷却。
 * 冷却命中或抓取失败都返回空数组——调用方降级为「用已有快照」，绝不把异常抛给用户。
 */
function refreshGroup(
  group: HotSourceGroup,
  ctx: FetchContext,
  deps: RefreshDeps,
): Promise<HotSnapshot[]> {
  const existing = inFlight.get(group);
  if (existing) return existing;

  const since = Date.now() - (lastAttemptAt.get(group) ?? 0);
  if (since < refreshCooldownMs()) return Promise.resolve([]);
  lastAttemptAt.set(group, Date.now());

  const task = (async () => {
    try {
      const snapshots = await deps.fetchGroup(group, ctx);
      if (snapshots.length > 0) await deps.persist(snapshots);
      return snapshots;
    } catch {
      // 上游挂了 / 落库失败：热榜是锦上添花的能力，不能让它拖垮调用方
      return [];
    }
  })().finally(() => inFlight.delete(group));

  inFlight.set(group, task);
  return task;
}

interface RefreshDeps {
  fetchGroup: (group: HotSourceGroup, ctx: FetchContext) => Promise<HotSnapshot[]>;
  persist: (snapshots: readonly HotSnapshot[]) => Promise<unknown>;
}

const DEFAULT_DEPS: RefreshDeps = {
  fetchGroup,
  persist: persistHotSnapshots,
};

// ── 对外入口 ─────────────────────────────────────────────────────────────────

export interface LoadHotSnapshotsOptions {
  reader: HotSnapshotReader;
  now?: Date;
  signal?: AbortSignal;
  /**
   * 库里**一条快照都没有**时，是否同步抓一次。
   * true 用于用户在等结果的路径（首次冷启动总得有人付这个代价），受
   * `HOT_SYNC_FETCH_BUDGET_MS` 总预算约束；已有快照时永远走后台补抓，不阻塞。
   */
  allowSyncFetch?: boolean;
  /** 测试注入 */
  deps?: Partial<RefreshDeps>;
}

export interface LoadHotSnapshotsResult {
  /** 每平台最新一条，按数据日期新→旧无关，顺序由调用方决定 */
  snapshots: HotSnapshot[];
  /** 今天（Asia/Shanghai） */
  today: string;
  /** 数据日期已落后于「该源最新可得日期」的平台 */
  outdatedPlatforms: HotPlatform[];
  /**
   * 后台补抓任务。**路由层必须把它交给 `after()`**（next/server），
   * 否则响应一返回，这个 promise 就可能连带被回收，SWR 的「后台补」那一半形同虚设。
   */
  pendingRefresh?: Promise<void>;
}

/** 快照的数据日期是否已是该源能给的最新一天 */
export function isSnapshotCurrent(
  snapshot: HotSnapshot,
  today: string,
): boolean {
  const lag = daysBetween(today, snapshot.capturedDate);
  return lag <= EXPECTED_LAG_DAYS[groupOf(snapshot.platform)];
}

/**
 * 取热榜快照：先回库里最近的，再决定是否补抓（stale-while-revalidate）。
 *
 * 契约：**永不因为上游/落库失败而抛错**。最坏情况是返回空数组 + 空 outdated，
 * 调用方据此如实告诉用户「暂无数据」。
 */
export async function loadHotSnapshots(
  options: LoadHotSnapshotsOptions,
): Promise<LoadHotSnapshotsResult> {
  const now = options.now ?? new Date();
  const today = shanghaiDate(now);
  const deps: RefreshDeps = { ...DEFAULT_DEPS, ...options.deps };

  let snapshots: HotSnapshot[] = [];
  try {
    snapshots = await readLatestSnapshots(options.reader);
  } catch {
    // 读不到就当空库处理：下面的抓取逻辑会尝试补，最坏返回空
    snapshots = [];
  }

  const byGroup = new Map<HotSourceGroup, HotSnapshot[]>();
  for (const snapshot of snapshots) {
    const group = groupOf(snapshot.platform);
    byGroup.set(group, [...(byGroup.get(group) ?? []), snapshot]);
  }

  const staleGroups = HOT_SOURCE_GROUPS.filter((group) => {
    const owned = byGroup.get(group) ?? [];
    return owned.length === 0 || owned.some((s) => !isSnapshotCurrent(s, today));
  });
  // 一条快照都没有的组才允许同步抓——有旧数据就先回旧的，绝不让用户等
  const emptyGroups = staleGroups.filter(
    (group) => (byGroup.get(group) ?? []).length === 0,
  );

  if (options.allowSyncFetch && emptyGroups.length > 0) {
    const budgetMs = syncBudgetMs();
    const fetched = await Promise.all(
      emptyGroups.map((group) =>
        refreshGroup(group, { now, signal: options.signal, budgetMs }, deps),
      ),
    );
    snapshots = [...snapshots, ...fetched.flat()];
  }

  // 剩下的（有旧数据但不是最新一天）交给后台
  const backgroundGroups = staleGroups.filter(
    (group) => !emptyGroups.includes(group) || !options.allowSyncFetch,
  );
  const pendingRefresh =
    backgroundGroups.length > 0
      ? Promise.all(
          backgroundGroups.map((group) =>
            refreshGroup(
              group,
              { now, signal: undefined, budgetMs: backgroundBudgetMs() },
              deps,
            ),
          ),
        ).then(() => undefined)
      : undefined;

  return {
    snapshots,
    today,
    outdatedPlatforms: snapshots
      .filter((s) => !isSnapshotCurrent(s, today))
      .map((s) => s.platform),
    ...(pendingRefresh ? { pendingRefresh } : {}),
  };
}
