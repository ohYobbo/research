import path from "node:path";
import { after } from "next/server";
import { UUID_RE } from "@/lib/api/uuid";
import {
  streamDeepSeek,
  type DeepSeekTool,
  type ModelMessage,
} from "@/lib/ai/deepseek";
import type { ChatMessage, SourceRef } from "@/lib/ai/types";
import {
  loadSkillCatalog,
  readSkillContent,
  readSkillFile,
} from "@/lib/skills/catalog";
import { tavilySearch } from "@/lib/search/tavily";
import {
  type CharBudget,
  createCharBudget,
  resolveBudgetChars,
} from "@/lib/search/budget";
import {
  availableDataTools,
  dataToolsForRound,
  findDataTool,
} from "@/lib/search/data-tools";
import {
  buildInjectionDefenseSuffix,
  getInjectionNonce,
  sanitizeUntrusted,
  wrapUntrusted,
} from "@/lib/search/untrusted";
import { isEmbeddingEnabled } from "@/lib/rag/embed";
import { retrieveChunks, type RetrievedChunk } from "@/lib/rag/retrieve";
import {
  loadFulltextAttachments,
  expandSmallDocsToFulltext,
  expandChunksToSections,
} from "@/lib/documents/fulltext";
import { createClient } from "@/lib/supabase/server";
import { getChatRateLimiter } from "@/lib/limits/rate-limit";

export const dynamic = "force-dynamic";

const MAX_TOOL_ROUNDS = 16;
/** 单条联网网页正文进上下文的上限（再受请求级共享预算约束） */
const MAX_WEB_SOURCE_CHARS = 2_000;
/** Tavily 生成式摘要的上限 */
const MAX_WEB_ANSWER_CHARS = 2_000;

const LOAD_SKILL_TOOL: DeepSeekTool = {
  type: "function",
  function: {
    name: "load_skill",
    description: "加载指定名称的 SKILL.md 全文到当前对话上下文",
    parameters: {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Skill 的 kebab-case 名称（必须来自系统提示中的列表）",
        },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
};

// CC 风格补充文件按需加载：SKILL.md 正文里引用 references/xxx.md 时，模型用此工具单独拉取
const READ_SKILL_FILE_TOOL: DeepSeekTool = {
  type: "function",
  function: {
    name: "read_skill_file",
    description:
      "读取已加载 skill 目录下的补充文件全文。仅当 SKILL.md 正文引用了某个 references/*.md 且确需其细节时调用",
    parameters: {
      type: "object",
      properties: {
        skill: {
          type: "string",
          description: "Skill 的 kebab-case 名称（必须来自系统提示中的列表）",
        },
        path: {
          type: "string",
          description:
            "相对该 skill 目录的文件路径，必须以 references/ 开头且为 .md，如 references/fields.md",
        },
      },
      required: ["skill", "path"],
      additionalProperties: false,
    },
  },
};

// 联网搜索：模型自主判断何时调用（实时/最新类问题），后端无关键词匹配。
// 仅当配置了 TAVILY_API_KEY 时注册；无 key 时行为与现状一致。
const WEB_SEARCH_TOOL: DeepSeekTool = {
  type: "function",
  function: {
    name: "web_search",
    description:
      "联网搜索互联网获取实时/最新信息（新闻、近期事件、最新版本、当前价格或数据等）。当问题涉及你训练数据之后或你不确定的最新内容时调用；纯知识性、推理性问题不要调用。",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "检索关键词或问题，使用与用户问题相同的语言",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
};

// 文档库检索（RAG）：检索用户上传的私有文档。仅当配置了 EMBEDDING_API_KEY 时注册。
const KNOWLEDGE_SEARCH_TOOL: DeepSeekTool = {
  type: "function",
  function: {
    name: "knowledge_search",
    description:
      "检索用户上传的文档库（私有资料）。当问题可能由用户自己上传的文档内容回答时调用；与用户文档无关的问题不要调用。",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "检索关键词或问题，使用与用户问题相同的语言",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
};

interface ChatBody {
  messages: ChatMessage[];
  /** 本会话附件的 document id（来自输入框「+」上传）。检索范围 = 全局库 ∪ 这些附件。 */
  attachedDocIds?: string[];
}

function badRequest(message: string) {
  return new Response(JSON.stringify({ error: message }), {
    status: 400,
    headers: { "content-type": "application/json" },
  });
}

function isValidMessages(v: unknown): v is ChatMessage[] {
  return (
    Array.isArray(v) &&
    v.length > 0 &&
    v.every((m) => {
      const msg = m as Partial<ChatMessage> | null;
      return (
        !!msg &&
        typeof msg === "object" &&
        (msg.role === "user" || msg.role === "assistant") &&
        typeof msg.content === "string" &&
        msg.content.trim().length > 0
      );
    })
  );
}

function buildSystemSuffix(
  catalog: Array<{ name: string; description: string }>,
): string {
  if (catalog.length === 0) return "";
  const lines = catalog.map((s) => `- ${s.name} — ${s.description}`).join("\n");
  return (
    "\n\n## 可用技能（Skills）\n" +
    "当用户问题涉及以下能力，请通过 load_skill 工具加载完整 SKILL 内容后再回答；可在同一轮内连续加载多个。\n\n" +
    lines
  );
}

function buildWebSearchSuffix(maxSearches: number): string {
  return (
    "\n\n## 联网搜索\n" +
    "当问题涉及实时/最新信息（新闻、近期事件、最新版本、当前价格或数据等）且你不确定时，" +
    "请先用 web_search 工具检索再回答；纯知识性或推理性问题无需联网。" +
    `本次对话最多检索 ${maxSearches} 次，请把握检索时机；达到上限后请基于已检索到的信息作答。` +
    "检索结果常为英文，阅读后请在思考过程和回答中一律转用简体中文表述。" +
    "引用检索到的网页信息时，请在相应句子末尾用 [n] 标注来源编号（n 为来源列表中该条的编号）；" +
    "可在一句话末尾连续标注多个，如 [1][2]；不要编造未出现在来源列表中的编号。"
  );
}

function buildKnowledgeSearchSuffix(maxSearches: number): string {
  return (
    "\n\n## 文档库检索\n" +
    "用户可能上传过文档。当问题可能由用户自己的文档/资料回答（如「我的文档里…」「根据上传的资料…」" +
    "或就某专有内容发问）时，请用 knowledge_search 工具检索其文档库再作答；与用户文档无关的纯知识/实时问题不要调用。" +
    `本次对话最多检索 ${maxSearches} 次，达到上限后请基于已检索到的内容作答。` +
    "引用文档片段时同样在句末用 [n] 标注来源编号（n 为来源列表中该条编号），可连续标注多个，不要编造编号。"
  );
}

// 本会话已带附件时追加：模型看不到附件的存在，需显式告知并要求据此检索作答。
// 偏向「默认检索」——用户既然上传了，通常就是要据此回答，除非问题明显与文档无关。
function buildAttachmentHint(count: number): string {
  return (
    "\n\n## 本会话附件（重要）\n" +
    `用户在本会话上传了 ${count} 份文档作为附件，通常就是希望据此作答。` +
    "除非问题明显与文档无关（闲聊、纯计算等），否则回答前必须先调用 knowledge_search 检索附件内容，" +
    "并基于检索结果作答、用 [n] 标注来源，不要仅凭常识直接回答。"
  );
}

// 全文投喂：把附件小文档的归一化 markdown 直接放进 system，模型无需检索即可通读。
// 内容套注入围栏（wrapUntrusted）+ 消毒（sanitizeUntrusted），与检索结果同等视为不可信数据。
// clipped 篇在标题标注「仅前段」，omittedTitles 在段末点名——让模型知道哪些没看全，
// 避免它据截断/缺失内容却当作完整资料作答（对齐 loadFulltextAttachments 的精确告知）。
function buildFulltextSuffix(
  docs: Array<{ index: number; title: string; markdown: string; clipped: boolean }>,
  omittedTitles: string[],
  nonce: string,
): string {
  const body = docs
    .map(
      (d) =>
        `【文档 [${d.index}]：${sanitizeUntrusted(d.title)}${
          d.clipped ? "（仅前段·因长度截断）" : ""
        }】\n${sanitizeUntrusted(d.markdown)}`,
    )
    .join("\n\n");
  const anyClipped = docs.some((d) => d.clipped);
  const omittedNote =
    omittedTitles.length > 0
      ? "\n\n注意：以下文档因超出本次上下文预算未纳入全文：" +
        omittedTitles.map((t) => sanitizeUntrusted(t)).join("、") +
        "。若问题涉及它们，请提示用户单独提问或精简后重新上传，不要臆测其内容。"
      : "";
  return (
    "\n\n## 本会话上传的文档全文（重要）\n" +
    "用户上传了以下文档作为本次对话资料，请优先据此作答；引用其中具体内容时" +
    "在句末用 [n] 标注来源编号（n 为下方文档编号）。" +
    (anyClipped ? "（标注「仅前段」的文档因过长仅提供前段。）" : "") +
    "\n" +
    wrapUntrusted(nonce, body) +
    omittedNote
  );
}

/** 当前日期（按 Asia/Shanghai 计算，防跨午夜差日），形如 `2026-06-11 星期四` */
function buildCurrentDate(): string {
  const now = new Date();
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const weekday = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    weekday: "long",
  }).format(now);
  return `${ymd} ${weekday}`;
}

/**
 * 注入当前日期到系统提示：模型默认会回落到训练数据时代的"现在"，
 * 不告知真实日期就会按旧年份写检索词、判定较新内容为"未来/错误"。此处显式纠正。
 */
function buildDateSuffix(): string {
  return (
    "\n\n## 当前时间\n" +
    `当前日期：${buildCurrentDate()}（UTC+8）。` +
    "涉及「最新/今年/现在/近期」等相对时间表述时，一律以此日期为准，" +
    "不要默认停留在你训练数据的时间；联网检索到的较新内容（含本年度及更晚）应予采信，" +
    "不要因与训练记忆不符而判定为错误或未来信息。"
  );
}

/** env 正整数解析：非法/非正数回落默认值 */
function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** 单次问答内 web_search 执行次数上限：env `TAVILY_MAX_SEARCHES` 可配，默认 5 */
function parseMaxWebSearch(): number {
  return envInt("TAVILY_MAX_SEARCHES", 5);
}

/** 单次问答内 knowledge_search 执行次数上限（每次 = 1 次嵌入 API + 1 次 RPC）：env `RAG_MAX_SEARCHES`，默认 5 */
function parseMaxKnowledgeSearch(): number {
  return envInt("RAG_MAX_SEARCHES", 5);
}

// 入参硬上限：防滥用与内存放大（env 可调，非法回落默认）。
// content-length 预检只拦「诚实声明体积」的客户端；chunked 或谎报头的请求
// 仍会被 json 解析后的 messages 条数/总字符上限兜住。
const DEFAULT_MAX_BODY_BYTES = 256 * 1024;
const DEFAULT_MAX_MESSAGES = 80;
const DEFAULT_MAX_TOTAL_CHARS = 120_000;
const MAX_ATTACHED_DOCS = 10;

interface TavilySearchResult {
  answer?: string;
  sources: Array<{
    title: string;
    url: string;
    content: string;
    publishedDate?: string;
  }>;
}

/**
 * 把一次检索结果按全局来源登记表编号，产出「给模型阅读的文本」并就地更新登记表。
 * 编号按 url 去重并跨多次检索保持稳定（已出现的 url 复用旧编号，不新增登记项）。
 * 返回 changed 标记是否有新来源加入（用于决定是否下发 sources 事件）。
 */
function formatSearchForModel(
  query: string,
  result: TavilySearchResult,
  registry: SourceRef[],
  urlToIndex: Map<string, number>,
  nonce: string,
  budget: CharBudget,
): { text: string; changed: boolean } {
  // 防间接注入：answer/title/content 均为不可信外部网页文本，先中和标记关键字，
  // 最后整段用数据围栏包裹（registry 仍存原始 title，仅供前端展示，不回传模型）。
  // 单条网页正文此前没有任何上限：Tavily 一条 content 可达数千字，乘上多次检索
  // 足以把上下文吃穿。现在每条都先按 MAX_WEB_SOURCE_CHARS 截断，再从请求级共享池扣减，
  // 池空之后新来的正文只剩标题与链接（仍可被 [n] 引用，不至于整条丢失）。
  const lines: string[] = [`联网搜索结果（query: "${query}"）`];
  if (result.answer) {
    lines.push(
      `\n【摘要】\n${budget.clip(sanitizeUntrusted(result.answer), MAX_WEB_ANSWER_CHARS)}`,
    );
  }

  if (result.sources.length === 0) {
    lines.push("\n未找到相关网页结果。");
    return { text: wrapUntrusted(nonce, lines.join("\n")), changed: false };
  }

  let changed = false;
  lines.push("\n【来源】");
  for (const s of result.sources) {
    let idx = urlToIndex.get(s.url);
    if (idx === undefined) {
      idx = registry.length + 1;
      urlToIndex.set(s.url, idx);
      registry.push({
        index: idx,
        title: s.title,
        url: s.url,
        ...(s.publishedDate ? { publishedDate: s.publishedDate } : {}),
      });
      changed = true;
    }
    // publishedDate 同样来自外部网页（Tavily 透传），一并消毒——此前只消毒了
    // title/content，注入文本可以借「发布时间」字段绕过中和直达模型
    const dateLine = s.publishedDate
      ? `\n发布时间：${sanitizeUntrusted(s.publishedDate)}`
      : "";
    const clipped = budget.clip(
      sanitizeUntrusted(s.content),
      MAX_WEB_SOURCE_CHARS,
    );
    lines.push(
      `\n[${idx}] ${sanitizeUntrusted(s.title)}${dateLine}\n${s.url}\n${clipped}`,
    );
  }
  return { text: wrapUntrusted(nonce, lines.join("\n")), changed };
}

/**
 * 把文档检索片段按全局来源登记表编号，产出给模型阅读的文本并就地更新登记表。
 * 与 formatSearchForModel 同构：复用同一登记表（[n] 跨 web/doc 连续）、套注入围栏、中和不可信正文。
 * 片段按 chunk id 去重；登记表存原始标题/章节供前端展示（不回传模型）。
 */

/** 章节标注：优先层级面包屑（如「运维手册 > 消息队列」），回落最内层标题。 */
function sectionOf(ch: RetrievedChunk): string | undefined {
  const path = ch.metadata.headingPath;
  if (path && path.length > 0) return path.join(" > ");
  return ch.metadata.heading;
}

function formatChunksForModel(
  query: string,
  chunks: RetrievedChunk[],
  registry: SourceRef[],
  chunkIdToIndex: Map<string, number>,
  nonce: string,
): { text: string; changed: boolean } {
  const lines: string[] = [`文档库检索结果（query: "${query}"）`];
  if (chunks.length === 0) {
    lines.push("\n未在你的文档库中找到相关内容。");
    return { text: wrapUntrusted(nonce, lines.join("\n")), changed: false };
  }

  let changed = false;
  lines.push("\n【片段】");
  for (const ch of chunks) {
    let idx = chunkIdToIndex.get(ch.id);
    if (idx === undefined) {
      idx = registry.length + 1;
      chunkIdToIndex.set(ch.id, idx);
      registry.push({
        index: idx,
        kind: "doc",
        title: ch.documentTitle,
        docId: ch.documentId,
        ...(sectionOf(ch) ? { section: sectionOf(ch) } : {}),
        // 片段内容（脱敏）随来源下发，供前端点击引用标签弹窗查看
        content: sanitizeUntrusted(ch.content),
      });
      changed = true;
    }
    const section = sectionOf(ch);
    const sectionLine = section
      ? `（章节：${sanitizeUntrusted(section)}）`
      : "";
    lines.push(
      `\n[${idx}] ${sanitizeUntrusted(ch.documentTitle)}${sectionLine}\n${sanitizeUntrusted(ch.content)}`,
    );
  }
  return { text: wrapUntrusted(nonce, lines.join("\n")), changed };
}

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return new Response(JSON.stringify({ error: "未登录" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }

  // 按用户限流（每分钟 + 每日）：LLM/搜索/嵌入都是付费调用，先于一切解析拦截
  const rate = getChatRateLimiter().check(user.id);
  if (!rate.allowed) {
    return new Response(
      JSON.stringify({
        error:
          rate.scope === "day"
            ? "今日对话次数已达上限，请明天再试"
            : "请求过于频繁，请稍后再试",
      }),
      {
        status: 429,
        headers: {
          "content-type": "application/json",
          ...(rate.retryAfterSeconds
            ? { "retry-after": String(rate.retryAfterSeconds) }
            : {}),
        },
      },
    );
  }

  // 预检 content-length：超限直接拒，避免 req.json() 把超大 body 整读进内存
  const contentLength = Number(req.headers.get("content-length"));
  const maxBodyBytes = envInt("CHAT_MAX_BODY_BYTES", DEFAULT_MAX_BODY_BYTES);
  if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
    return new Response(
      JSON.stringify({ error: `请求体超过大小上限（${maxBodyBytes} 字节）` }),
      { status: 413, headers: { "content-type": "application/json" } },
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return badRequest("请求体不是合法 JSON");
  }

  const messages = (raw as Partial<ChatBody> | null)?.messages;
  if (!isValidMessages(messages)) {
    return badRequest("messages 必填，且为非空的 user/assistant 对话数组");
  }
  const maxMessages = envInt("CHAT_MAX_MESSAGES", DEFAULT_MAX_MESSAGES);
  if (messages.length > maxMessages) {
    return badRequest(`messages 超过条数上限（${maxMessages}）`);
  }
  const totalChars = messages.reduce((sum, m) => sum + m.content.length, 0);
  const maxTotalChars = envInt("CHAT_MAX_TOTAL_CHARS", DEFAULT_MAX_TOTAL_CHARS);
  if (totalChars > maxTotalChars) {
    return badRequest(`messages 总长度超过上限（${maxTotalChars} 字符）`);
  }
  // 本会话附件 docId（输入框「+」上传）：仅取字符串项，非字符串项忽略（兼容旧行为）；
  // 字符串项必须是 UUID（服务端生成的 document id），非法格式/超量视为脏请求直接 400
  const rawDocIds = (raw as Partial<ChatBody> | null)?.attachedDocIds;
  const attachedDocIds = Array.isArray(rawDocIds)
    ? rawDocIds.filter((x): x is string => typeof x === "string")
    : [];
  if (attachedDocIds.length > MAX_ATTACHED_DOCS) {
    return badRequest(`attachedDocIds 超过数量上限（${MAX_ATTACHED_DOCS}）`);
  }
  if (attachedDocIds.some((id) => !UUID_RE.test(id))) {
    return badRequest("attachedDocIds 含非法 id（须为 UUID）");
  }

  const skillsRoot = path.join(process.cwd(), "skills");
  const catalog = await loadSkillCatalog(skillsRoot);
  const webSearchEnabled = !!process.env.TAVILY_API_KEY;
  const ragEnabled = isEmbeddingEnabled();
  // 外部数据工具由注册表驱动（见 lib/search/data-tools.ts）：这里只算「配置齐备」，
  // 每轮是否下发还要看依赖 skill 有没有被加载。
  const catalogSkillNames = new Set(catalog.map((skill) => skill.name));
  const dataTools = availableDataTools(catalogSkillNames);
  const maxWebSearch = parseMaxWebSearch();
  const maxKnowledgeSearch = parseMaxKnowledgeSearch();

  // 全文投喂：附件里未入 RAG 的小文档（含无嵌入时的全部附件），读派生 md 全文注入。
  // 不依赖 ragEnabled——这正是无嵌入环境下附件仍能被模型看到的路径。查询/下载失败降级为空。
  const { docs: fulltextDocs, omittedTitles: fulltextOmitted } =
    attachedDocIds.length > 0
      ? await loadFulltextAttachments(supabase, user.id, attachedDocIds)
      : { docs: [], omittedTitles: [] as string[] };
  const hasFulltext = fulltextDocs.length > 0;

  // 联网、文档库、小红书参考检索与全文投喂都会引入不可信数据，启用间接注入防护。
  const untrustedSources =
    webSearchEnabled || ragEnabled || dataTools.length > 0 || hasFulltext;
  const injectionNonce = untrustedSources ? getInjectionNonce() : "";

  // 全文文档占据来源编号 [1..k]（先于检索结果登记），供正文 [n] 引用与来源卡展示
  const fulltextSources: SourceRef[] = fulltextDocs.map((d, i) => ({
    index: i + 1,
    kind: "doc",
    title: d.title,
    docId: d.docId,
    content: sanitizeUntrusted(d.markdown).slice(0, 500),
  }));

  // 本会话带附件：模型本身看不到「用户传了文档」，需显式告知并促其检索（走 RAG 的大文档）。
  const hasAttachments = ragEnabled && attachedDocIds.length > 0;
  const systemSuffix =
    buildDateSuffix() +
    buildSystemSuffix(catalog) +
    (webSearchEnabled ? buildWebSearchSuffix(maxWebSearch) : "") +
    (ragEnabled ? buildKnowledgeSearchSuffix(maxKnowledgeSearch) : "") +
    (hasAttachments ? buildAttachmentHint(attachedDocIds.length) : "") +
    (hasFulltext
      ? buildFulltextSuffix(
          fulltextDocs.map((d, i) => ({
            index: i + 1,
            title: d.title,
            markdown: d.markdown,
            clipped: d.clipped,
          })),
          fulltextOmitted,
          injectionNonce,
        )
      : "") +
    (untrustedSources
      ? buildInjectionDefenseSuffix(injectionNonce, [
          ...(webSearchEnabled ? ["web_search"] : []),
          ...(ragEnabled ? ["knowledge_search"] : []),
          ...dataTools.map((spec) => spec.name),
        ])
      : "");

  const baseTools: DeepSeekTool[] = [
    ...(catalog.length > 0 ? [LOAD_SKILL_TOOL, READ_SKILL_FILE_TOOL] : []),
    ...(webSearchEnabled ? [WEB_SEARCH_TOOL] : []),
    ...(ragEnabled ? [KNOWLEDGE_SEARCH_TOOL] : []),
  ];

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      // 客户端断开后流会被取消，此时再 enqueue/close 会抛错，统一吞掉。
      const send = (obj: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
        } catch {
          // 流已取消/关闭，忽略后续写入
        }
      };
      const sendRaw = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          // 同上
        }
      };

      // 服务端会话累积（含 tool_calls 与 tool 消息）；前端不感知。
      // 入参可能带前端持久化字段（如 assistant.sources），只取模型需要的 role/content，
      // 避免脏字段发往 DeepSeek。
      const conv: ModelMessage[] = messages.map((m) => ({
        role: m.role,
        content: m.content,
      }));
      // 本次请求各类外部检索的执行次数（各自独立上限）
      let webSearchCount = 0;
      let knowledgeSearchCount = 0;
      // 本轮已加载的 skill（数据工具的门控依据）与各数据工具的调用次数
      const loadedSkillNames = new Set<string>();
      const dataToolCalls = new Map<string, number>();
      // 请求级共享字符预算：所有 untrusted 工具结果从同一池扣减
      const untrustedBudget = createCharBudget(resolveBudgetChars());
      // 单次问答内的全局来源登记表：按 url 去重、分配从 1 起的全局编号，
      // 跨多次 web_search 保持稳定，供模型用 [n] 引用、前端渲染来源卡。
      // 全文投喂的文档已预占 [1..k]，检索结果编号自 registry.length 起接续。
      const sourceRegistry: SourceRef[] = [...fulltextSources];
      const urlToIndex = new Map<string, number>();
      // 文档检索片段按 chunk id 去重，与 web 共用 sourceRegistry（[n] 跨两类连续）
      const chunkIdToIndex = new Map<string, number>();
      // 把 supabase.rpc 适配成返回 Promise<{data,error}>（real client 的 rpc 返回 builder）
      const ragRpc = {
        rpc: async (fn: string, args: Record<string, unknown>) => {
          const { data, error } = await supabase.rpc(fn, args);
          return { data, error };
        },
      };

      // 全文投喂的文档来源先行下发，前端即可渲染来源卡（正文 [n] 与之对应）
      if (fulltextSources.length > 0) {
        send({ type: "sources", sources: [...sourceRegistry] });
      }

      try {
        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          const roundTools = [
            ...baseTools,
            ...dataToolsForRound({
              loadedSkills: loadedSkillNames,
              catalogSkills: catalogSkillNames,
            }),
          ];
          const tools = roundTools.length > 0 ? roundTools : undefined;
          const calls: Array<{ id: string; name: string; arguments: string }> =
            [];
          let reasoningContent: string | undefined;
          let sawDone = false;
          // 本轮流出的正文：若该轮最终以 tool_calls 收尾，这段就是草稿/过渡语（见下方 answer_retract）
          let contentAcc = "";

          for await (const ev of streamDeepSeek(conv, {
            signal: req.signal,
            tools,
            systemSuffix,
          })) {
            if (ev.type === "tool_call_complete") {
              calls.push(...ev.calls);
              reasoningContent = ev.reasoningContent;
              continue;
            }
            if (ev.type === "done") {
              sawDone = true;
              continue;
            }
            if (ev.type === "answer") contentAcc += ev.delta;
            // thinking / answer / skill / error 直通
            send(ev);
          }

          if (calls.length === 0) {
            if (sawDone) send({ type: "done" });
            break;
          }

          // 把模型的 tool_calls 作为 assistant 消息存入对话历史。
          // DeepSeek thinking 模式要求 reasoning_content 与 tool_calls 一并回传。
          //
          // content 刻意存 ""：这一轮流出的正文（若有）是草稿/过渡语，前端收到下面的
          // answer_retract 后会把它丢弃、不计入回答，故「用户确实没看到它」。
          // 两边对齐后模型会在后续轮完整输出终稿——一次回答只留唯一一份稿子。
          // 反过来若把 contentAcc 存回去，模型会以为用户已读，只补一句「改好了」，
          // 而屏幕上那份已被丢弃，用户最终什么都拿不到。
          conv.push({
            role: "assistant",
            content: "",
            ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
            tool_calls: calls.map((c) => ({
              id: c.id,
              type: "function",
              function: { name: c.name, arguments: c.arguments },
            })),
          });

          // 本轮流出过正文却还要继续调工具 → 那是中间稿/过渡语，通知前端撤回丢弃
          if (contentAcc.trim().length > 0) {
            send({ type: "answer_retract" });
          }

          for (const c of calls) {
            // read_skill_file：CC 风格补充文件按需加载
            if (c.name === "read_skill_file") {
              let skill = "";
              let relPath = "";
              try {
                const args = JSON.parse(c.arguments || "{}") as {
                  skill?: unknown;
                  path?: unknown;
                };
                if (typeof args.skill !== "string" || args.skill.length === 0) {
                  throw new Error("read_skill_file 缺少合法的 skill 参数");
                }
                if (typeof args.path !== "string" || args.path.length === 0) {
                  throw new Error("read_skill_file 缺少合法的 path 参数");
                }
                skill = args.skill;
                relPath = args.path;
              } catch (e) {
                const msg = e instanceof Error ? e.message : "解析 tool 参数失败";
                send({
                  type: "skill",
                  name: relPath || skill || "?",
                  status: "error",
                  error: msg,
                  kind: "reference",
                });
                conv.push({
                  role: "tool",
                  tool_call_id: c.id,
                  content: `error: ${msg}`,
                });
                continue;
              }

              const refName = `${skill}/${relPath}`;
              send({ type: "skill", name: refName, status: "loading", kind: "reference" });
              try {
                const content = await readSkillFile(skillsRoot, skill, relPath);
                conv.push({ role: "tool", tool_call_id: c.id, content });
                send({ type: "skill", name: refName, status: "loaded", kind: "reference" });
              } catch (e) {
                const msg = e instanceof Error ? e.message : "读取补充文件失败";
                conv.push({
                  role: "tool",
                  tool_call_id: c.id,
                  content: `error: ${msg}`,
                });
                send({
                  type: "skill",
                  name: refName,
                  status: "error",
                  error: msg,
                  kind: "reference",
                });
              }
              continue;
            }

            // web_search：Tavily 联网搜索（kind:"search"，计入「用了 N 个技能」）
            if (c.name === "web_search") {
              // 达到本次对话 web_search 次数上限：不再检索，回限额提示让模型用已有信息收尾。
              // 不渲染 chip（这次没有真正联网）。
              if (webSearchCount >= maxWebSearch) {
                conv.push({
                  role: "tool",
                  tool_call_id: c.id,
                  content: `已达本次对话联网搜索次数上限（${maxWebSearch} 次），无法继续检索，请基于已检索到的信息作答，不要再调用 web_search。`,
                });
                continue;
              }
              let query = "";
              try {
                const args = JSON.parse(c.arguments || "{}") as {
                  query?: unknown;
                };
                if (
                  typeof args.query !== "string" ||
                  args.query.trim().length === 0
                ) {
                  throw new Error("web_search 缺少合法的 query 参数");
                }
                query = args.query.trim();
              } catch (e) {
                const msg = e instanceof Error ? e.message : "解析 tool 参数失败";
                send({
                  type: "skill",
                  name: query || "?",
                  status: "error",
                  error: msg,
                  kind: "search",
                });
                conv.push({
                  role: "tool",
                  tool_call_id: c.id,
                  content: `error: ${msg}`,
                });
                continue;
              }

              send({ type: "skill", name: query, status: "loading", kind: "search" });
              webSearchCount++;
              try {
                const result = await tavilySearch(query, { signal: req.signal });
                const { text, changed } = formatSearchForModel(
                  query,
                  result,
                  sourceRegistry,
                  urlToIndex,
                  injectionNonce,
                  untrustedBudget,
                );
                conv.push({ role: "tool", tool_call_id: c.id, content: text });
                send({ type: "skill", name: query, status: "loaded", kind: "search" });
                // 有新来源加入登记表时下发累积来源（前端整体替换），供来源卡与正文 [n] 引用
                if (changed) {
                  send({ type: "sources", sources: [...sourceRegistry] });
                }
              } catch (e) {
                const msg = e instanceof Error ? e.message : "联网搜索失败";
                conv.push({
                  role: "tool",
                  tool_call_id: c.id,
                  content: `error: ${msg}`,
                });
                send({
                  type: "skill",
                  name: query,
                  status: "error",
                  error: msg,
                  kind: "search",
                });
              }
              continue;
            }

            // knowledge_search：检索用户上传的文档库（RAG，kind:"knowledge"）
            if (c.name === "knowledge_search") {
              // 与 web_search 对称的次数闸：每次调用 = 1 次嵌入 API + 1 次 RPC，
              // 达上限后回限额提示让模型用已有信息收尾，不渲染 chip。
              if (knowledgeSearchCount >= maxKnowledgeSearch) {
                conv.push({
                  role: "tool",
                  tool_call_id: c.id,
                  content: `已达本次对话文档检索次数上限（${maxKnowledgeSearch} 次），无法继续检索，请基于已检索到的内容作答，不要再调用 knowledge_search。`,
                });
                continue;
              }
              let query = "";
              try {
                const args = JSON.parse(c.arguments || "{}") as {
                  query?: unknown;
                };
                if (
                  typeof args.query !== "string" ||
                  args.query.trim().length === 0
                ) {
                  throw new Error("knowledge_search 缺少合法的 query 参数");
                }
                query = args.query.trim();
              } catch (e) {
                const msg = e instanceof Error ? e.message : "解析 tool 参数失败";
                send({ type: "skill", name: query || "?", status: "error", error: msg, kind: "knowledge" });
                conv.push({
                  role: "tool",
                  tool_call_id: c.id,
                  content: `error: ${msg}`,
                });
                continue;
              }

              send({ type: "skill", name: query, status: "loading", kind: "knowledge" });
              knowledgeSearchCount++;
              try {
                const chunks = await retrieveChunks({
                  supabase: ragRpc,
                  userId: user.id,
                  query,
                  docIds: attachedDocIds,
                });
                // small-to-big：命中的小文档整篇回填（替代单块），补足 RAG 召回损失。
                // 回填失败自动降级为原命中块，不影响检索结果。
                // 两级回填共享一份 md 缓存：小文档整篇 + 大文档父节，一个文档只下载一次
                const mdCache = new Map<string, string>();
                const expanded = await expandChunksToSections(
                  supabase,
                  user.id,
                  await expandSmallDocsToFulltext(supabase, user.id, chunks, {
                    mdCache,
                  }),
                  { mdCache },
                );
                const { text, changed } = formatChunksForModel(
                  query,
                  expanded,
                  sourceRegistry,
                  chunkIdToIndex,
                  injectionNonce,
                );
                conv.push({ role: "tool", tool_call_id: c.id, content: text });
                send({ type: "skill", name: query, status: "loaded", kind: "knowledge" });
                if (changed) {
                  send({ type: "sources", sources: [...sourceRegistry] });
                }
              } catch (e) {
                const msg = e instanceof Error ? e.message : "文档检索失败";
                conv.push({
                  role: "tool",
                  tool_call_id: c.id,
                  content: `error: ${msg}`,
                });
                send({ type: "skill", name: query, status: "error", error: msg, kind: "knowledge" });
              }
              continue;
            }

            // 注册表驱动的外部数据工具（小红书热笔记 / 公众号爆款 …）：
            // 门控、限额、入参校验、执行、围栏包装全部来自 data-tools.ts 的一条记录。
            const dataTool = findDataTool(c.name);
            if (dataTool) {
              const configured = dataTools.some((s) => s.name === dataTool.name);
              if (!configured || !loadedSkillNames.has(dataTool.requiredSkill)) {
                conv.push({
                  role: "tool",
                  tool_call_id: c.id,
                  content: `error: ${dataTool.name} 仅在本轮成功加载 ${dataTool.requiredSkill} 后可用`,
                });
                continue;
              }

              const maxCalls = dataTool.maxCalls();
              const used = dataToolCalls.get(dataTool.name) ?? 0;
              if (used >= maxCalls) {
                conv.push({
                  role: "tool",
                  tool_call_id: c.id,
                  content: dataTool.limitMessage(maxCalls),
                });
                continue;
              }

              let input: Record<string, unknown>;
              try {
                input = dataTool.parse(c.arguments);
              } catch (error) {
                const message =
                  error instanceof Error ? error.message : "解析 tool 参数失败";
                conv.push({
                  role: "tool",
                  tool_call_id: c.id,
                  content: `error: ${message}`,
                });
                continue;
              }

              dataToolCalls.set(dataTool.name, used + 1);
              try {
                const result = await dataTool.execute(input, {
                  signal: req.signal,
                  budget: untrustedBudget,
                  // 读库能力（热榜快照要用）：复用 anon+RLS 客户端的 rpc 适配器，
                  // 读路径继续受 RLS 约束，不给工具 service-role。
                  db: ragRpc,
                  // 后台补抓优先交给 after()（流结束后请求上下文即回收，裸浮空
                  // promise 有可能被连带掐掉）。拿不到请求作用域时（测试、非请求上下文）
                  // 退回浮空 promise：本流是长连接，通常也能跑完；任务内部已吞掉一切
                  // 异常，不会变成 unhandled rejection。
                  scheduleBackground: (task) => {
                    try {
                      after(task);
                    } catch {
                      void task;
                    }
                  },
                });
                // untrusted 的（外部抓来的）才消毒 + 进数据围栏；
                // 自产结果（如 lint 报告）原样进上下文，套围栏反而是在说自己的话不可信。
                const content = dataTool.untrusted
                  ? wrapUntrusted(
                      injectionNonce,
                      sanitizeUntrusted(JSON.stringify(result)),
                    )
                  : typeof result === "string"
                    ? result
                    : JSON.stringify(result);
                conv.push({ role: "tool", tool_call_id: c.id, content });
              } catch (error) {
                const message =
                  error instanceof Error ? error.message : "外部数据查询失败";
                conv.push({
                  role: "tool",
                  tool_call_id: c.id,
                  content: `error: ${message}`,
                });
              }
              continue;
            }

            // load_skill（含未知工具名兜底）
            let argName = "";
            try {
              const args = JSON.parse(c.arguments || "{}") as {
                name?: unknown;
              };
              if (typeof args.name !== "string" || args.name.length === 0) {
                throw new Error("load_skill 缺少合法的 name 参数");
              }
              argName = args.name;
            } catch (e) {
              const msg = e instanceof Error ? e.message : "解析 tool 参数失败";
              send({ type: "skill", name: argName || "?", status: "error", error: msg, kind: "skill" });
              conv.push({
                role: "tool",
                tool_call_id: c.id,
                content: `error: ${msg}`,
              });
              continue;
            }

            send({ type: "skill", name: argName, status: "loading", kind: "skill" });
            try {
              const content = await readSkillContent(skillsRoot, argName);
              conv.push({ role: "tool", tool_call_id: c.id, content });
              loadedSkillNames.add(argName);
              send({ type: "skill", name: argName, status: "loaded", kind: "skill" });
            } catch (e) {
              const msg = e instanceof Error ? e.message : "读取 skill 失败";
              conv.push({
                role: "tool",
                tool_call_id: c.id,
                content: `error: ${msg}`,
              });
              send({ type: "skill", name: argName, status: "error", error: msg, kind: "skill" });
            }
          }

          if (round === MAX_TOOL_ROUNDS - 1) {
            send({ type: "error", message: "工具加载次数超限" });
          }
        }
      } catch {
        send({ type: "error", message: "服务异常" });
      } finally {
        sendRaw("data: [DONE]\n\n");
        try {
          controller.close();
        } catch {
          // 已关闭，忽略
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      // 关闭 nginx 反代缓冲，否则 SSE 会被攒到缓冲区刷出，破坏实时流式
      "x-accel-buffering": "no",
    },
  });
}
