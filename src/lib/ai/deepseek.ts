import OpenAI from "openai";
import type { AiEvent, ToolCall } from "./types";

const DEFAULT_SYSTEM_PROMPT =
  "你是一个有帮助的中文助手。无论检索结果或参考资料是什么语言（包括英文），" +
  "你的思考过程（reasoning）与最终回答都必须使用简体中文；可保留必要的英文专有名词" +
  "（产品名、术语、缩写等）原文，但叙述与推理一律用中文。" +
  "用户可能基于你上一轮的回答提出修改或追加意见，" +
  "请结合完整对话历史持续优化你的回答，保持上下文连贯、直接给出改进后的结果。";

const MODEL = process.env.DEEPSEEK_MODEL || "deepseek-v4-flash";
const BASE_URL = process.env.DEEPSEEK_BASE_URL || "https://api.deepseek.com";

export interface DeepSeekTool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

/**
 * 兼容 OpenAI 的服务端会话消息（可含 tool_calls 与 role:"tool"）。
 * 仅用于 `streamDeepSeek` 输入；前端的 `ChatMessage` 是它的子集。
 */
export type ModelMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | {
      role: "assistant";
      content: string;
      /** DeepSeek thinking 模式特有：上一轮模型产生的 reasoning_content 必须随 assistant 回传 */
      reasoning_content?: string;
      tool_calls?: Array<{
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }>;
    }
  | { role: "tool"; tool_call_id: string; content: string };

export interface StreamOptions {
  signal?: AbortSignal;
  /** OpenAI tools 入参；为空表示不启用工具调用 */
  tools?: DeepSeekTool[];
  /** 拼到默认 system prompt 末尾的额外内容（如 skill 目录） */
  systemSuffix?: string;
}

type DeepSeekDeltaToolCall = {
  index: number;
  id?: string;
  type?: "function";
  function?: { name?: string; arguments?: string };
};
type DeepSeekChunk = {
  choices: {
    delta?: {
      content?: string | null;
      reasoning_content?: string | null;
      tool_calls?: DeepSeekDeltaToolCall[];
    };
  }[];
};
type CreateStream = (
  body: Record<string, unknown>,
  opts?: { signal?: AbortSignal },
) => Promise<AsyncIterable<DeepSeekChunk>>;

export interface CompleteOptions {
  signal?: AbortSignal;
  /** 输出上限；标题这类短任务给小值即可 */
  maxTokens?: number;
}

/**
 * 短补全的超时预算。**必须显式设**：openai-node 默认 timeout=10 分钟、maxRetries=2，且超时本身会被
 * 重试——最坏 ~30 分钟。这类调用挂在同步主流程（导出）上，那等于把导出拖成网关超时、直接失败。
 * 实测关掉 thinking 后 ~1.4s 出结果，8s 已很宽裕；配合 maxRetries=0，最坏只多等 8s 即回退。
 */
const COMPLETE_TIMEOUT_MS = 8_000;

/**
 * 一次性（非流式）短补全，用于标题生成这类小任务。
 *
 * **必须显式关掉 thinking**（`thinking: { type: "disabled" }`）：thinking 模式下 reasoning token
 * 与 content 共用 max_tokens 预算——实测不关的话 max_tokens=64 会被 reasoning
 * 全部吃光（reasoning_tokens=64、content=""、finish_reason="length"）；就算放到 512 也照样被吃光
 * （耗时还涨到 ~10s）。关掉后 64 token 足够，~1.4s 出结果。拟标题不需要思维链。
 * 注意 `reasoning_effort: "none"` 不可用（API 只接受 high/low/medium/max/xhigh）。
 *
 * 任何失败（缺 key / 网络 / 限流 / 超时 / 返回空）一律返回 null 交由调用方回退——
 * 它服务的是锦上添花的场景，绝不能把主流程（如导出）拖垮：**慢**和**错**都算拖垮，
 * 故除 catch-all 外还必须卡死 timeout + 不重试（见 COMPLETE_TIMEOUT_MS）。
 */
export async function completeDeepSeek(
  messages: ModelMessage[],
  options: CompleteOptions = {},
): Promise<string | null> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return null;
  const client = new OpenAI({
    apiKey,
    baseURL: BASE_URL,
    timeout: COMPLETE_TIMEOUT_MS,
    // 不重试：重试会把最坏等待翻倍，而标题失败的代价只是回退问题串，不值得让导出多等。
    maxRetries: 0,
  });
  try {
    const res = await client.chat.completions.create(
      {
        model: MODEL,
        stream: false,
        max_tokens: options.maxTokens ?? 64,
        thinking: { type: "disabled" },
        messages: messages as OpenAI.ChatCompletionMessageParam[],
      } as unknown as OpenAI.ChatCompletionCreateParamsNonStreaming,
      { signal: options.signal },
    );
    return res.choices[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

export async function* streamDeepSeek(
  messages: ModelMessage[],
  options: StreamOptions = {},
): AsyncIterable<AiEvent> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    yield { type: "error", message: "服务未配置 DEEPSEEK_API_KEY" };
    return;
  }

  const client = new OpenAI({ apiKey, baseURL: BASE_URL });
  // 必须 bind 到 completions，否则方法脱离 this 调用时内部访问 this._client 会抛错。
  const create = client.chat.completions.create.bind(
    client.chat.completions,
  ) as unknown as CreateStream;

  const systemContent =
    DEFAULT_SYSTEM_PROMPT + (options.systemSuffix ?? "");

  const body: Record<string, unknown> = {
    model: MODEL,
    stream: true,
    reasoning_effort: "high",
    thinking: { type: "enabled" },
    messages: [{ role: "system", content: systemContent }, ...messages],
  };
  if (options.tools && options.tools.length > 0) {
    body.tools = options.tools;
  }

  try {
    const stream = await create(body, { signal: options.signal });

    // 按 OpenAI 规范：同一 tool_call 的 id/name/arguments 可能分散在多帧，
    // 按 index 累积到完整结构再一次性发出 tool_call_complete。
    const acc = new Map<number, ToolCall>();
    // DeepSeek thinking 模式：本轮模型产生的 reasoning_content 必须随 assistant 消息
    // 在下一轮回传给 API，否则 400 The reasoning_content in the thinking mode must be passed back
    let reasoningAcc = "";

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta;
      if (!delta) continue;
      if (delta.reasoning_content) {
        reasoningAcc += delta.reasoning_content;
        yield { type: "thinking", delta: delta.reasoning_content };
      }
      if (delta.content) {
        yield { type: "answer", delta: delta.content };
      }
      for (const tc of delta.tool_calls ?? []) {
        const prev = acc.get(tc.index) ?? { id: "", name: "", arguments: "" };
        if (tc.id) prev.id = tc.id;
        if (tc.function?.name) prev.name = tc.function.name;
        if (tc.function?.arguments) prev.arguments += tc.function.arguments;
        acc.set(tc.index, prev);
      }
    }

    if (acc.size > 0) {
      // 按 index 升序输出，对应模型给出的 tool_calls 顺序
      const calls = [...acc.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([, v]) => v);
      yield {
        type: "tool_call_complete",
        calls,
        reasoningContent: reasoningAcc || undefined,
      };
    }
    yield { type: "done" };
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") return;
    yield { type: "error", message: "调用模型失败，请稍后重试" };
  }
}
