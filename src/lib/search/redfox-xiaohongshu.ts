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

const ENDPOINT = "xhs/search/search";
const MAX_DESC_CHARS = 800;

export interface XiaohongshuSearchInput {
  keyword: string;
  startDate?: string;
  endDate?: string;
}

export interface XiaohongshuHotNote {
  noteId: string;
  title: string;
  desc: string;
  authorNickname: string;
  createTime: string;
  noteLink: string;
  authorLink: string;
  interactiveCount: number;
  likedCount: number;
  collectedCount: number;
  commentsCount: number;
  sharedCount: number;
  totalScore: number;
  relevanceScore: number;
  popularityScore: number;
  recencyScore: number;
}

export interface XiaohongshuSearchResult {
  keyword: string;
  total: number;
  dateRange: {
    startDate: string;
    endDate: string;
  };
  items: XiaohongshuHotNote[];
}

export interface XiaohongshuSearchOptions extends RedfoxRequestOptions {
  /** 请求级共享字符预算；不传则退化为本次调用独占的默认额度 */
  budget?: CharBudget;
}

function normalizeNote(value: unknown): XiaohongshuHotNote | null {
  const item = asRecord(value);
  if (!item) return null;
  const noteId = text(item.id, 128);
  const authorId = text(item.authorId, 128);
  const title = text(item.title, 120) || text(item.desc, 120);
  if (!noteId && !title) return null;

  return {
    noteId,
    title: title || "无标题",
    desc: text(item.desc, MAX_DESC_CHARS),
    authorNickname: text(item.authorNickname, 80),
    createTime: text(item.createTime, 32),
    noteLink:
      safeHttpUrl(item.shareInfoLink) ||
      (noteId ? `https://www.xiaohongshu.com/explore/${noteId}` : ""),
    authorLink: authorId
      ? `https://www.xiaohongshu.com/user/profile/${authorId}`
      : "",
    interactiveCount: count(item.interactiveCount),
    likedCount: count(item.likedCount),
    collectedCount: count(item.collectedCount),
    commentsCount: count(item.commentsCount),
    sharedCount: count(item.sharedCount),
    totalScore: count(item.totalScore),
    relevanceScore: count(item.relevanceScore),
    popularityScore: count(item.popularityScore),
    recencyScore: count(item.recencyScore),
  };
}

export async function searchXiaohongshuHotNotes(
  input: XiaohongshuSearchInput,
  options: XiaohongshuSearchOptions = {},
): Promise<XiaohongshuSearchResult> {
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
      source: "datahub-research-xiaohongshu-write",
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
  };
  const budget = options.budget ?? createCharBudget(DEFAULT_UNTRUSTED_BUDGET_CHARS);
  const candidates = data.articles
    .slice(0, REDFOX_PAGE_SIZE)
    .map(normalizeNote)
    .filter((n): n is XiaohongshuHotNote => n !== null);

  return {
    ...base,
    items: budget.fitItems(candidates, (items) =>
      JSON.stringify({ ...base, items }),
    ),
  };
}
