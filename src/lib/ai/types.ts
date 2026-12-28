import type { SkillStatus } from "@/lib/skills/types";

/** 单次 tool call 完整结果（id + name + arguments 全部到位后才发出） */
export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
}

/**
 * 引用来源。`index` 为单次问答内的全局编号（从 1 起），与模型正文里的 `[index]` 锚点对齐；
 * 前端据此渲染正文引用标签。web 来源按 url 去重、doc 来源按 chunk 去重，编号跨两类连续。
 * 随 assistant 消息持久化：web 来源只留展示字段（不含正文）；doc 来源额外保留被引片段的
 * content，供点击引用标签时弹窗即时展示（已在手，无需二次拉取）。content 体量受检索 top-k
 * 与每片段 token 上限封顶，与文档原文大小解耦。
 */
export interface SourceRef {
  index: number;
  title: string;
  /** 来源类型：web=联网检索，doc=文档 RAG；缺省按 web（向后兼容旧数据） */
  kind?: "web" | "doc";
  /** web 来源链接（doc 来源无 url） */
  url?: string;
  /** 发布日期（部分新闻类结果才有） */
  publishedDate?: string;
  /** doc 来源：所属文档 id 与片段所在章节 */
  docId?: string;
  section?: string;
  /** doc 来源：被引用片段的内容文本（已脱敏），供点击引用标签弹窗查看 */
  content?: string;
}

/**
 * 流式事件类型。
 *
 * - `thinking` / `answer`：增量文本，分别对应 reasoning_content / content
 * - `skill`：前端可见的 skill 加载状态（仅服务端 → 客户端发出）
 * - `tool_call_complete`：服务端内部用，表示一次 stream 中累积出的全部 tool_calls；
 *   仅在 `streamDeepSeek` → `/api/chat` 之间传递，**不会**通过 SSE 传给前端
 * - `answer_retract`：「本轮 answer 是草稿/过渡语」信号（见成员注释）
 * - `done` / `error`：终态
 */
export type AiEvent =
  | { type: "thinking"; delta: string }
  | { type: "answer"; delta: string }
  /**
   * 本轮流出的 answer 文本是**草稿/过渡语**（该轮以 tool_calls 收尾，模型还会继续输出），
   * 不属于最终交付。前端应直接丢弃这段文本——服务端同时以 `content: ""` 落模型上下文，
   * 两边对齐「用户没看到它」，模型会在后续轮完整输出终稿。
   */
  | { type: "answer_retract" }
  | {
      type: "skill";
      name: string;
      status: SkillStatus;
      error?: string;
      /** `skill`=load_skill 技能；`reference`=read_skill_file 补充文件；`search`=web_search 联网；`knowledge`=knowledge_search 文档库；缺省按 skill */
      kind?: "skill" | "reference" | "search" | "knowledge";
    }
  | {
      type: "tool_call_complete";
      calls: ToolCall[];
      /** DeepSeek thinking 模式要求 reasoning_content 与 tool_calls 一并回传 */
      reasoningContent?: string;
    }
  /** 联网检索累积的来源（cumulative，按 url 去重并带全局编号）；每次新增来源后下发，前端整体替换 */
  | { type: "sources"; sources: SourceRef[] }
  | { type: "done" }
  | { type: "error"; message: string };

export type ChatRole = "user" | "assistant" | "system";

/** user 消息携带的本会话附件（输入框「+」上传），随会话持久化，气泡上回显 */
export interface MessageAttachment {
  id: string;
  name: string;
}

export interface ChatMessage {
  role: ChatRole;
  content: string;
  /** assistant 消息携带的引用来源（仅联网作答时有）；随会话持久化，供刷新/历史轮回显 */
  sources?: SourceRef[];
  /** user 消息发送时携带的附件（发送后落到该问题气泡，随会话持久化） */
  attachments?: MessageAttachment[];
  /**
   * assistant 消息：该轮为用户主动停止（半截答案）。随会话持久化，供历史轮回显
   * 「已停止生成」标记——以区分「手动停止」与「模型自身作答不完整/有问题」。
   * 发回 /api/chat 时被后端裁剪（仅取 role/content），不影响模型。
   */
  stopped?: boolean;
}

export interface StreamChatOptions {
  /** 本会话附件的 document id（输入框「+」上传）。检索范围 = 全局库 ∪ 这些附件。 */
  attachedDocIds?: string[];
}

export interface AiClient {
  streamChat(
    messages: ChatMessage[],
    opts?: StreamChatOptions,
    signal?: AbortSignal,
  ): AsyncIterable<AiEvent>;
}
