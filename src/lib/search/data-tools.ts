import type { DeepSeekTool } from "@/lib/ai/deepseek";

import { queryHotTopics } from "@/lib/hot/query";
import type { HotSnapshotReader } from "@/lib/hot/snapshots";
import { HOT_PLATFORMS, isHotPlatform, type HotPlatform } from "@/lib/hot/types";

import type { CharBudget } from "./budget";
import { searchGzhHotArticles } from "./redfox-gzh";
import { searchXiaohongshuHotNotes } from "./redfox-xiaohongshu";

/**
 * 外部数据工具注册表。
 *
 * 起因：加一个门控数据工具原先要改五处彼此不挨着的代码——env 门控计算、每轮 tools 组装、
 * 执行分发的 if 分支、skill 加载标记、以及 `untrusted.ts` 里那句写死工具名的防护声明。
 * 五处漏一处就是静默的安全或额度缺口（漏了防护声明 = 外部文本不进围栏）。
 *
 * 这里把一个工具的全部横切关注点收成一条记录，route 只按表驱动，加工具 = 加一条。
 * 注意范围：收口的是「按 skill 门控、无来源编号、无 chip」这一类工具——目前是两个 Redfox
 * 数据源加一个本地 linter。web_search 与 knowledge_search 形态不同（要登记来源编号、
 * 要发 sources 事件与 chip），留在 route 里，不强行塞进这张表。
 *
 * `untrusted` 决定结果要不要过消毒与数据围栏：外部抓来的文本必须过，
 * 我们自己算出来的（如 lint 报告）不必——但这个判断必须写在表里，不能散落在分发分支。
 */

export interface DataToolContext {
  /** 本轮已成功加载的 skill 名集合 */
  loadedSkills: ReadonlySet<string>;
  /** 目录里存在的 skill 名集合 */
  catalogSkills: ReadonlySet<string>;
}

export interface DataToolExecuteOptions {
  signal?: AbortSignal;
  budget: CharBudget;
  /**
   * 读库能力，只有需要它的工具会用（当前仅热榜快照）。
   * 传的是 anon + RLS 客户端包出来的 rpc 适配器——**不是 service-role**：
   * 读一律让 RLS 继续生效，service-role 只用于服务端写快照。
   */
  db?: HotSnapshotReader;
  /** 把后台任务交给运行时（路由层传 next/server 的 after） */
  scheduleBackground?: (task: Promise<void>) => void;
}

export interface DataToolSpec {
  name: string;
  /** 发给模型的 schema */
  tool: DeepSeekTool;
  /**
   * 结果是否为不可信外部文本。true → 消毒 + 进数据围栏，并出现在注入防护声明的清单里；
   * false → 我们自己生成的内容，原样进上下文。
   */
  untrusted: boolean;
  /** 该工具依赖的 skill：目录里没有它 → 工具整体不可用；本轮没加载它 → 不下发也不执行 */
  requiredSkill: string;
  /** 请求级可用性（env key 齐备等；skill 是否在目录里由调用方统一判断） */
  isConfigured(): boolean;
  /** 单次问答内的调用次数上限（env 可配） */
  maxCalls(): number;
  /** 达到上限时回给模型的话（引导它用已有数据收尾，而不是继续重试） */
  limitMessage(max: number): string;
  /** 入参校验：失败抛错，错误信息直接回给模型 */
  parse(rawArguments: string): Record<string, unknown>;
  /** 真正执行；返回值会被 JSON 序列化 → sanitize → 进数据围栏 */
  execute(
    input: Record<string, unknown>,
    options: DataToolExecuteOptions,
  ): Promise<unknown>;
}

/** env 正整数解析：非法/非正数回落默认值 */
function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** keyword + 可选日期区间，是两个 Redfox 检索工具共用的入参形状 */
function parseKeywordQuery(rawArguments: string): Record<string, unknown> {
  const args = JSON.parse(rawArguments || "{}") as {
    keyword?: unknown;
    startDate?: unknown;
    endDate?: unknown;
  };
  if (typeof args.keyword !== "string" || args.keyword.trim().length === 0) {
    throw new Error("keyword 必须是非空字符串");
  }
  if (args.startDate !== undefined && typeof args.startDate !== "string") {
    throw new Error("startDate 必须是字符串");
  }
  if (args.endDate !== undefined && typeof args.endDate !== "string") {
    throw new Error("endDate 必须是字符串");
  }
  return {
    keyword: args.keyword.trim(),
    ...(args.startDate ? { startDate: args.startDate } : {}),
    ...(args.endDate ? { endDate: args.endDate } : {}),
  };
}

const DATE_RANGE_PROPERTIES = {
  startDate: {
    type: "string",
    description: "可选，查询开始日期，格式 YYYY-MM-DD，最早为当前日期前 30 天",
  },
  endDate: {
    type: "string",
    description: "可选，查询结束日期，格式 YYYY-MM-DD，不得晚于当前日期",
  },
} as const;

const XIAOHONGSHU_TOOL: DataToolSpec = {
  name: "search_xiaohongshu_hot_notes",
  untrusted: true,
  requiredSkill: "xiaohongshu-write",
  tool: {
    type: "function",
    function: {
      name: "search_xiaohongshu_hot_notes",
      description:
        "为当前小红书成稿任务查询近期热门笔记作为写作参考。仅在已加载 xiaohongshu-write 且用户明确要求产出、改写或优化小红书文案时使用；不得用于独立爆款分析、热门笔记查询、赛道研究或运营策略。",
      parameters: {
        type: "object",
        properties: {
          keyword: {
            type: "string",
            description: "具体写作选题，不能是空字符串或宽泛赛道词",
          },
          ...DATE_RANGE_PROPERTIES,
        },
        required: ["keyword"],
        additionalProperties: false,
      },
    },
  },
  isConfigured: () => !!process.env.REDFOX_API_KEY,
  maxCalls: () => envInt("XIAOHONGSHU_MAX_SEARCHES", 2),
  limitMessage: (max) =>
    `已达本次对话小红书参考查询次数上限（${max} 次），请基于已有数据完成文案，不要再调用 search_xiaohongshu_hot_notes。`,
  parse: parseKeywordQuery,
  execute: (input, options) =>
    searchXiaohongshuHotNotes(
      input as { keyword: string; startDate?: string; endDate?: string },
      { signal: options.signal, budget: options.budget },
    ),
};

const GZH_TOOL: DataToolSpec = {
  name: "search_gzh_hot_articles",
  untrusted: true,
  requiredSkill: "writer",
  tool: {
    type: "function",
    function: {
      name: "search_gzh_hot_articles",
      description:
        "为当前公众号写作任务查询近期同赛道爆款文章，用于标题模式与选题对标。" +
        "返回标题、约 150 字的截断摘要、阅读/点赞/转发数与原文链接——**没有正文全文**，" +
        "因此可用于拆解标题钩子和判断选题热度，不能用于结构级全文拆解（那需要用户自己粘贴原文）。" +
        "仅在已加载 writer 且用户明确要求写、改公众号文章或起标题时使用；不得用于独立的爆款分析或赛道研究。",
      parameters: {
        type: "object",
        properties: {
          keyword: {
            type: "string",
            description: "具体选题或赛道关键词，不能为空字符串",
          },
          ...DATE_RANGE_PROPERTIES,
        },
        required: ["keyword"],
        additionalProperties: false,
      },
    },
  },
  isConfigured: () => !!process.env.REDFOX_API_KEY,
  maxCalls: () => envInt("GZH_MAX_SEARCHES", 2),
  limitMessage: (max) =>
    `已达本次对话公众号对标查询次数上限（${max} 次），请基于已有数据完成写作，不要再调用 search_gzh_hot_articles。`,
  parse: parseKeywordQuery,
  execute: (input, options) =>
    searchGzhHotArticles(
      input as { keyword: string; startDate?: string; endDate?: string },
      { signal: options.signal, budget: options.budget },
    ),
};

const HOT_TOPICS_TOOL: DataToolSpec = {
  name: "get_hot_topics",
  // 榜单标题是平台 UGC，且是**从我们自己的库里读出来的**——存储型注入通道。
  // 标 untrusted 是这条链路唯一的围栏来源：route 据此消毒 + 套数据围栏。
  untrusted: true,
  requiredSkill: "trend-research",
  tool: {
    type: "function",
    function: {
      name: "get_hot_topics",
      description:
        "查询各平台热榜快照（微博/知乎/抖音/B站/百度/头条/快手实时榜 + 小红书爆款日榜），" +
        "用于选题与趋势判断。返回每个平台的名次榜单、跨平台同时在榜的话题（含连续在榜天数），" +
        "以及每个榜的**数据日期**。" +
        "注意：数据可能不是今天的（小红书日榜上游滞后约 1 天），返回里的 coverage 字段" +
        "写明了每个榜的日期与缺失情况，向用户转述时必须带上日期，不要一律说成「今天的热榜」。" +
        "热度数值跨平台单位不统一，不要比较或加总。" +
        "仅在已加载 trend-research 且用户在问热点、趋势或让你帮想选题时使用。",
      parameters: {
        type: "object",
        properties: {
          platforms: {
            type: "array",
            items: { type: "string", enum: HOT_PLATFORMS.map((p) => p.id) },
            description: "可选，只看这些平台；不传则返回全部",
          },
          topN: {
            type: "number",
            description: "可选，每个平台取前 N 条，默认 20，上限 50",
          },
        },
        required: [],
        additionalProperties: false,
      },
    },
  },
  // 热榜读的是自己库里的快照，没有 key 也能读（只是不会自动更新），故恒为 true。
  // 能不能抓新数据取决于 SUPABASE_SERVICE_ROLE_KEY，那是降级而不是不可用。
  isConfigured: () => true,
  maxCalls: () => envInt("HOT_TOPICS_MAX_CALLS", 3),
  limitMessage: (max) =>
    `已达本次对话热榜查询次数上限（${max} 次），请基于已拿到的榜单继续，不要再调用 get_hot_topics。`,
  parse: (rawArguments) => {
    const args = JSON.parse(rawArguments || "{}") as {
      platforms?: unknown;
      topN?: unknown;
    };
    const platforms: HotPlatform[] = Array.isArray(args.platforms)
      ? args.platforms.filter(isHotPlatform)
      : [];
    if (Array.isArray(args.platforms) && platforms.length === 0) {
      throw new Error(
        `platforms 里没有可识别的平台，可选值：${HOT_PLATFORMS.map((p) => p.id).join("、")}`,
      );
    }
    const rawTopN = Number(args.topN);
    return {
      ...(platforms.length > 0 ? { platforms } : {}),
      ...(Number.isFinite(rawTopN) && rawTopN > 0
        ? { topN: Math.floor(rawTopN) }
        : {}),
    };
  },
  execute: async (input, options) => {
    if (!options.db) {
      throw new Error("热榜查询不可用：缺少数据库访问能力");
    }
    return queryHotTopics(
      input as { platforms?: HotPlatform[]; topN?: number },
      {
        reader: options.db,
        budget: options.budget,
        signal: options.signal,
        // 模型调它时用户正在等回答，允许冷启动同步抓一次（受 HOT_SYNC_FETCH_BUDGET_MS 约束）
        allowSyncFetch: true,
        ...(options.scheduleBackground
          ? { scheduleBackground: options.scheduleBackground }
          : {}),
      },
    );
  },
};

export const DATA_TOOLS: readonly DataToolSpec[] = [
  XIAOHONGSHU_TOOL,
  GZH_TOOL,
  HOT_TOPICS_TOOL,
];

/** 本请求配置齐备（env + skill 在目录里）的工具；用于决定是否启用注入防护 */
export function availableDataTools(
  catalogSkills: ReadonlySet<string>,
): DataToolSpec[] {
  return DATA_TOOLS.filter(
    (spec) => spec.isConfigured() && catalogSkills.has(spec.requiredSkill),
  );
}

/** 本轮可下发给模型的工具 schema：在 available 基础上再要求依赖 skill 已加载 */
export function dataToolsForRound(ctx: DataToolContext): DeepSeekTool[] {
  return availableDataTools(ctx.catalogSkills)
    .filter((spec) => ctx.loadedSkills.has(spec.requiredSkill))
    .map((spec) => spec.tool);
}

export function findDataTool(name: string): DataToolSpec | undefined {
  return DATA_TOOLS.find((spec) => spec.name === name);
}

/**
 * 所有会把**外部**文本喂进上下文的工具名，供注入防护声明列举（防止漏改）。
 * 只含 untrusted 的——将来若有自产结果类工具（linter 之类），不该出现在「不可信数据」声明里。
 */
export function untrustedToolNames(
  catalogSkills: ReadonlySet<string>,
): string[] {
  return availableDataTools(catalogSkills)
    .filter((spec) => spec.untrusted)
    .map((spec) => spec.name);
}
