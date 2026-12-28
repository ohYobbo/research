/** 注入式 fetch：默认用全局 fetch，测试可传入桩 */
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface TavilySearchOptions {
  signal?: AbortSignal;
  /** 仅测试注入；默认全局 fetch */
  fetchImpl?: FetchLike;
}

interface TavilyResult {
  title?: string;
  url?: string;
  content?: string;
  /** Tavily 对部分结果（尤其 news）返回的发布日期，回传给模型判断时效 */
  published_date?: string;
}
interface TavilyResponse {
  answer?: string;
  results?: TavilyResult[];
}

/** 单条来源（规范化后）。content 仅供模型阅读，前端引用卡片只用 title/url。 */
export interface TavilySource {
  title: string;
  url: string;
  content: string;
  /** 发布日期（部分新闻类结果才有），供模型判断时效与前端展示 */
  publishedDate?: string;
}

/** tavilySearch 结构化结果：摘要 + 规范化来源列表（全局编号与模型文本格式化由 route 负责） */
export interface TavilySearchResult {
  answer?: string;
  sources: TavilySource[];
}

/**
 * 调 Tavily 联网搜索，返回**结构化**结果（摘要 + 规范化来源列表）。
 * 给模型阅读的全局编号文本由调用方（route）按全局来源登记表格式化——因为编号要跨
 * 单次问答内的多次检索保持稳定，必须由持有登记表的一方统一分配。
 *
 * 读取 env：
 * - `TAVILY_API_KEY`（必填，无则抛错）
 * - `TAVILY_SEARCH_DEPTH`（默认 `basic`，可选 `advanced`）
 * - `TAVILY_MAX_RESULTS`（默认 5）
 * - `TAVILY_BASE_URL`（默认 `https://api.tavily.com`）
 *
 * 无 key / 非 200 / 网络异常时抛出 Error，由调用方（route）兜底成 error 帧。
 */
export async function tavilySearch(
  query: string,
  options: TavilySearchOptions = {},
): Promise<TavilySearchResult> {
  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) throw new Error("未配置 TAVILY_API_KEY");

  const baseUrl = process.env.TAVILY_BASE_URL || "https://api.tavily.com";
  const searchDepth = process.env.TAVILY_SEARCH_DEPTH || "basic";
  const maxResults = Number(process.env.TAVILY_MAX_RESULTS) || 5;
  const fetchImpl = options.fetchImpl ?? (fetch as FetchLike);

  const res = await fetchImpl(`${baseUrl}/search`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      query,
      search_depth: searchDepth,
      include_answer: true,
      max_results: maxResults,
    }),
    signal: options.signal,
  });

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Tavily 搜索失败（${res.status}）${detail ? ": " + detail.slice(0, 200) : ""}`,
    );
  }

  const data = (await res.json()) as TavilyResponse;
  return normalizeResponse(data);
}

/** 规范化 Tavily 响应：过滤无 url 的结果（无法引用），补标题回落，映射发布日期字段 */
function normalizeResponse(data: TavilyResponse): TavilySearchResult {
  const answer = data.answer?.trim() ? data.answer.trim() : undefined;
  const sources: TavilySource[] = (data.results ?? [])
    .filter((r): r is TavilyResult & { url: string } => !!r.url?.trim())
    .map((r) => {
      const date = r.published_date?.trim();
      return {
        title: r.title?.trim() || "(无标题)",
        url: r.url.trim(),
        content: r.content?.trim() || "",
        ...(date ? { publishedDate: date } : {}),
      };
    });
  return { ...(answer ? { answer } : {}), sources };
}
