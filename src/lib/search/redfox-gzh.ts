import {
  type CharBudget,
  createCharBudget,
  DEFAULT_UNTRUSTED_BUDGET_CHARS,
} from "./budget";
import {
  asRecord,
  count,
  postRedfox,
  type RedfoxRequestOptions,
  REDFOX_PAGE_SIZE,
  resolveDateRange,
  safeHttpUrl,
  text,
} from "./redfox-common";

/**
 * 公众号爆款文章检索（Redfox `gzh/search/hotArticle`）。
 *
 * **能力边界（务必如实告诉模型）**：本接口拿不到正文全文。
 * Phase 0 已实测：`summary` 在 150 字符处截断，微信文章 URL 直抓会撞验证页，
 * Tavily extract 也取不到，供应商的「优质库」详情接口对榜单文章覆盖 0/3。
 * 所以这个数据源只够做**标题模式与选题对标**，做不了结构级拆解——
 * 需要结构级拆解时，得让用户自己把爆款全文粘进来。
 */

const ENDPOINT = "gzh/search/hotArticle";
/** summary 上游即截断在 150，这里留一点余量兜住偶发超长 */
const MAX_SUMMARY_CHARS = 200;

export interface GzhSearchInput {
  keyword: string;
  startDate?: string;
  endDate?: string;
}

export interface GzhHotArticle {
  articleId: string;
  title: string;
  /** 上游截断在 150 字符，不是全文 */
  summary: string;
  author: string;
  publicTime: string;
  articleLink: string;
  /** 上游 10w+ 封顶为 100001 */
  clicksCount: number;
  likeCount: number;
  shareCount: number;
  commentsCount: number;
  watchCount: number;
  totalScore: number;
  relevanceScore: number;
  popularityScore: number;
  recencyScore: number;
}

export interface GzhSearchResult {
  keyword: string;
  total: number;
  dateRange: {
    startDate: string;
    endDate: string;
  };
  /** 提示模型别把 summary 当全文用 */
  coverage: string;
  items: GzhHotArticle[];
}

export interface GzhSearchOptions extends RedfoxRequestOptions {
  /** 请求级共享字符预算；不传则退化为本次调用独占的默认额度 */
  budget?: CharBudget;
}

export const GZH_COVERAGE_NOTE =
  "summary 为上游截断的摘要（约 150 字），非正文全文；需要结构级拆解请让用户粘贴原文。";

function normalizeArticle(value: unknown): GzhHotArticle | null {
  const item = asRecord(value);
  if (!item) return null;
  const articleId = text(item.id, 128);
  const title = text(item.title, 200);
  if (!articleId && !title) return null;

  // publicTagInfo / imageUrl 等字段刻意不取：前者是塞了专辑链接的大块嵌套 JSON
  // （既吃预算又是额外的注入面），后者对写作对标没用。
  return {
    articleId,
    title: title || "无标题",
    summary: text(item.summary, MAX_SUMMARY_CHARS),
    author: text(item.author, 80) || text(item.sourceUsernickname, 80),
    publicTime: text(item.publicTime, 32),
    articleLink: safeHttpUrl(item.url),
    clicksCount: count(item.clicksCount),
    likeCount: count(item.likeCount),
    shareCount: count(item.shareCount),
    commentsCount: count(item.commentsCount),
    watchCount: count(item.watchCount),
    totalScore: count(item.totalScore),
    relevanceScore: count(item.relevanceScore),
    popularityScore: count(item.popularityScore),
    recencyScore: count(item.recencyScore),
  };
}

export async function searchGzhHotArticles(
  input: GzhSearchInput,
  options: GzhSearchOptions = {},
): Promise<GzhSearchResult> {
  const keyword = input.keyword.trim();
  if (!keyword || keyword.length > 100) {
    throw new Error("keyword 必须是 1–100 个字符");
  }

  const now = options.now ?? new Date();
  const dateRange = resolveDateRange(input, now);
  const data = await postRedfox(
    ENDPOINT,
    {
      keyword,
      pageNum: 1,
      pageSize: REDFOX_PAGE_SIZE,
      ...dateRange,
      source: "datahub-research-writer",
    },
    options,
  );

  if (!Array.isArray(data.articles)) {
    throw new Error("Redfox API 响应格式错误");
  }

  const base = {
    keyword: text(data.keyword, 100) || keyword,
    total: count(data.total),
    dateRange,
    coverage: GZH_COVERAGE_NOTE,
  };
  const budget =
    options.budget ?? createCharBudget(DEFAULT_UNTRUSTED_BUDGET_CHARS);
  const candidates = data.articles
    .slice(0, REDFOX_PAGE_SIZE)
    .map(normalizeArticle)
    .filter((a): a is GzhHotArticle => a !== null);

  return {
    ...base,
    items: budget.fitItems(candidates, (items) =>
      JSON.stringify({ ...base, items }),
    ),
  };
}
