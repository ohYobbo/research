/**
 * AI 热点（AI HOT 公开 API）的领域类型与视图登记表。
 *
 * 与社媒热榜（`src/lib/hot/`）的根本差异：**这里没有"热度值"**。上游给的热度信号是
 * `sourceCount`——有几个独立信源在报同一件事。它天生可比（就是个计数），也正是热榜里
 * 「跨平台同现 = 真热」那条判据的同构表达，所以直接当一等公民展示，不做任何折算。
 *
 * 另一条纪律来自上游文档的明确要求：**category 必须容忍未来新增值**。所以分类只用来
 * 拼请求参数，回来的数据一律不按 category 二次校验——上游加了新类，我们的既有标签
 * 照常工作，不会因为撞见没见过的字符串就崩。
 */

/** 条目分类。取值随上游演进，这里只登记「我们开了标签的」那几个 */
export type AiHotCategory =
  | "ai-models"
  | "ai-products"
  | "industry"
  | "paper"
  | "tip";

/** 抽屉里的一个标签 = 一个视图 */
export type AiHotView = "hot" | "latest" | AiHotCategory;

export interface AiHotViewMeta {
  id: AiHotView;
  /** 中文名，UI 标签直接用 */
  label: string;
  /**
   * 走哪个上游端点。`hot-topics` 是多信源共振榜，`items` 是近 7 天条目流。
   * 两者字段不同，卡片形态也不同（见 AiHotEntry）。
   */
  endpoint: "hot-topics" | "items";
  /** 传给 items 端点的 category 参数；`hot`/`latest` 不带 */
  category?: AiHotCategory;
}

/**
 * 标签顺序即优先级：「热点」是默认视图——多信源同时在报是最硬的"真热"信号，
 * 与热榜把「跨平台」设为默认页是同一个决定。
 */
export const AIHOT_VIEWS: readonly AiHotViewMeta[] = [
  { id: "hot", label: "热点", endpoint: "hot-topics" },
  { id: "latest", label: "最新", endpoint: "items" },
  { id: "ai-models", label: "模型", endpoint: "items", category: "ai-models" },
  {
    id: "ai-products",
    label: "产品",
    endpoint: "items",
    category: "ai-products",
  },
  { id: "industry", label: "行业", endpoint: "items", category: "industry" },
  { id: "paper", label: "论文", endpoint: "items", category: "paper" },
  { id: "tip", label: "技巧", endpoint: "items", category: "tip" },
];

const VIEW_BY_ID = new Map(AIHOT_VIEWS.map((v) => [v.id as string, v]));

export function isAiHotView(value: unknown): value is AiHotView {
  return typeof value === "string" && VIEW_BY_ID.has(value);
}

export function aiHotViewMeta(view: AiHotView): AiHotViewMeta {
  // 视图 id 只从 AIHOT_VIEWS 派生，取不到即为编码错误
  return VIEW_BY_ID.get(view) as AiHotViewMeta;
}

/**
 * 一张卡片的数据。七个视图共用一个结构、也共用一种版式（序号 + 标题 + 来源），
 * 唯一按视图有无的字段是 `sourceCount`——只有「热点」榜才有多信源计数。
 *
 * 上游条目流还带一段中文摘要，这里**刻意不收**：它只能铺在标题下面，会让同一个抽屉
 * 切个标签卡片高度就变一倍，破坏榜单最要紧的「一屏能扫几条恒定」。不展示就不搬运，
 * 免得留一个穿过网络却没人用的字段。
 */
export interface AiHotEntry {
  id: string;
  title: string;
  /** 已过 http(s) 白名单的原文链接；拿不到合法链接时缺省，卡片退化为不可点 */
  url?: string;
  /** 来源名（公众号 / X / RSS 站点等） */
  source?: string;
  /** 多少个独立信源在报这件事（仅「热点」视图） */
  sourceCount?: number;
  /** ISO 时间戳，展示层格式化成相对时间 */
  timestamp?: string;
}

export interface AiHotResult {
  view: AiHotView;
  entries: AiHotEntry[];
}
