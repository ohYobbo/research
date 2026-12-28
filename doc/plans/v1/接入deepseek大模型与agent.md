# 接入 DeepSeek 大模型与简单 Agent 系统 — 设计稿

> 本文是设计/规格（spec）。
> 配套已上线能力：登录见 [`登录流程说明.md`](./登录流程说明.md)，`/api/chat` 自动受登录守卫保护。

## 一、目标

把现有 mock AI 数据层替换为**真实 DeepSeek 接口**（`deepseek-v4-flash`，开启 thinking 模式），并构建一个**简单的 Agent 会话系统**支撑如下场景：

> 用户视角是「单次对话」——只看到最新一轮回答；但用户可基于上一轮回答输入「修改词」，AI 需带着此前对话记忆继续优化回答（实质多轮）。点「新对话」清空记忆重新开始。

API key 必须只存在于服务端，绝不下发浏览器。页面与现有 `AiEvent` 事件协议保持不变。

## 二、模型接口事实（已查证官方文档）

- OpenAI 兼容；base URL `https://api.deepseek.com`，端点 `/v1/chat/completions`，模型 id `deepseek-v4-flash`。
- 双模式（Thinking / Non-Thinking）。本项目**开启 thinking**：请求带 `reasoning_effort: "high"` 与 `thinking: { type: "enabled" }`。
- 流式 delta：`reasoning_content` = 思考内容，`content` = 最终回答。
- **历史回传时只带最终 `content`，不回传 `reasoning_content`**（DeepSeek 要求）。

## 三、分层架构

```
src/components/ai/ai-interaction.tsx   只渲染最新一轮 思考 + 回答，含「新对话」
        │
        ▼
src/lib/ai/use-agent.ts                Agent 层：持有 messages 历史，send(input) / reset()
        │  AiClient.streamChat(messages, signal): AsyncIterable<AiEvent>
        ▼
src/lib/ai/api-client.ts               客户端：POST /api/chat，读 SSE 流 → 解析为 AiEvent
        │  (SSE over fetch POST)
        ▼
src/app/api/chat/route.ts              服务端：校验 messages → 调 streamDeepSeek → SSE 回吐 AiEvent
        │
        ▼
src/lib/ai/deepseek.ts (server-only)   openai SDK 指向 DeepSeek，prepend 系统提示、开 thinking，
                                        把 reasoning_content/content 映射为 AiEvent
```

页面只依赖 `useAgent`；数据层（真实 / mock）可替换。

## 四、接口契约

```ts
// types.ts
export type AiEvent =                      // 保持不变
  | { type: "thinking"; delta: string }
  | { type: "answer"; delta: string }
  | { type: "done" }
  | { type: "error"; message: string };

export type ChatRole = "user" | "assistant" | "system";
export interface ChatMessage { role: ChatRole; content: string; }

export interface AiClient {
  streamChat(messages: ChatMessage[], signal?: AbortSignal): AsyncIterable<AiEvent>;
}
```

- `messages` 由 Agent 层构造，**不含 system**（系统提示在服务端 prepend，客户端不可篡改）。

## 五、文件结构

| 文件 | 职责 |
|---|---|
| `src/lib/ai/types.ts` | 新增 `ChatMessage`/`ChatRole`；`AiClient` 改为 `streamChat(messages)` |
| `src/lib/ai/deepseek.ts`（server-only） | `streamDeepSeek(messages, signal)`：openai SDK 调 DeepSeek、prepend 系统提示、开 thinking、映射 delta → `AiEvent` |
| `src/app/api/chat/route.ts` | `POST`：校验 `{messages}` → `streamDeepSeek` → `text/event-stream` 逐事件 `data: {json}\n\n` 回吐，末尾 `data: [DONE]` |
| `src/lib/ai/api-client.ts` | `createApiClient()`：`fetch` POST `/api/chat`，读 response 流、解析 SSE 帧 → yield `AiEvent` |
| `src/lib/ai/use-agent.ts` | Agent hook（由 `use-ai-stream` 演进）：持 `messages` 历史、`send(input)`、`reset()`，暴露 status/thinking/answer/elapsedMs/error；新 send/reset 取消在途请求 |
| `src/lib/ai/mock-client.ts` | 更新签名为 `streamChat(messages)`（用最后一条 user 消息），保留作测试/降级 |
| `src/components/ai/ai-interaction.tsx` | 默认 `createApiClient()`；用 `useAgent`；加「新对话」按钮；输入框承担「修改词」 |
| `.env.local` / `.env.example` | 新增 DeepSeek 相关环境变量 |

## 六、Agent 数据流

1. 用户输入 Q1 → `send(Q1)`：`{user,Q1}` 入历史 → `streamChat([{user,Q1}])` → 流式显示思考+回答 A1 → 完成 `{assistant,A1}` 入历史。
2. 用户基于 A1 输入修改词 M → `send(M)`：`{user,M}` 入历史 → `streamChat([{user,Q1},{assistant,A1},{user,M}])`（带记忆）→ 显示 A2 替换视图中的 A1。
3. 点「新对话」→ `reset()`：取消在途请求、清空 `messages` 与视图，回到初始态。

> 每次 `send` 视图里的 thinking/answer 先清空再流式填充，始终只呈现最新一轮。

## 七、关键实现决策

- **openai SDK**：`new OpenAI({ apiKey, baseURL })` 指向 DeepSeek。`stream:true` 迭代 chunk；`reasoning_content` 为非标准字段，从 `chunk.choices[0].delta` 取值时做类型转换；thinking 参数（`reasoning_effort`、`thinking`）随请求体透传（Node SDK 无 `extra_body`，以类型处理方式带上）。
- **SSE 传输**：服务端输出 `text/event-stream`，每个 `AiEvent` 一帧 `data: <json>\n\n`，结束 `data: [DONE]`。客户端因需 POST body 无法用原生 `EventSource`，改用 `fetch` + `ReadableStream` reader + 手写 SSE 帧解析（按 `\n\n` 分帧、剥离 `data: `、缓冲半行）。
- **系统提示**：固定在 `deepseek.ts` 服务端 prepend，定义 Agent 行为（结合完整历史、按用户修改意见持续优化上一轮回答）。
- **守卫**：`/api/chat` 已在 proxy matcher 覆盖范围内，未登录会被重定向，无需额外鉴权代码。

## 八、环境变量

| 变量 | 必填 | 默认 | 说明 |
|---|---|---|---|
| `DEEPSEEK_API_KEY` | 是 | — | 服务端持有，绝不下发浏览器；缺失时 `/api/chat` 返回 error 事件 |
| `DEEPSEEK_MODEL` | 否 | `deepseek-v4-flash` | 模型 id 覆盖 |
| `DEEPSEEK_BASE_URL` | 否 | `https://api.deepseek.com` | base URL 覆盖 |

## 九、错误处理

- 缺 `DEEPSEEK_API_KEY` / DeepSeek 非 2xx / 网络错 → 服务端 yield `{type:"error", message}`（友好文案，不泄露 key 与原始报文），客户端据此进入 error 态。
- 新 `send` 或「新对话」→ 通过 `AbortSignal` 取消在途请求；hook 保留单飞（running）保护。
- 客户端 SSE 解析失败 → `error` 事件。

## 十、测试（Vitest + RTL，对齐现有）

| 测试 | 覆盖点 |
|---|---|
| `deepseek.test.ts` | mock openai SDK 流 → 验 reasoning_content→thinking、content→answer、done；非 2xx / 缺 key → error |
| `api/chat/route.test.ts` | mock `streamDeepSeek` → 验 SSE 帧输出与 `[DONE]`；非法 body → 400 |
| `api-client.test.ts` | 喂模拟 SSE 流 → 验解析为正确 `AiEvent` 序列（含半帧缓冲） |
| `use-agent.test.ts` | fake client：send 累积回答、二轮 messages 含上轮 assistant、reset 清空、单飞保护 |
| `mock-client.test.ts` | 更新为 `streamChat` 签名 |
| `ai-interaction.test.tsx` | 更新注入 client；首轮渲染、二轮（修改词）、「新对话」清空 |

## 十一、范围与取舍（YAGNI）

- 不做多轮**展示**（历史气泡列表）——UI 仍单轮呈现，仅内部保留记忆。
- 不做 function calling / 工具调用（v4-flash 支持，后续按需）。
- 不做历史持久化（刷新即清空），不做 token 上限裁剪（长对话风险记入下方）。

## 十二、风险

| 风险 | 应对 |
|---|---|
| `reasoning_content` 为非标准字段，SDK 类型不含 | 取值处类型转换，运行时透传；以测试锁定行为 |
| 长对话累积超出上下文/成本 | 首版不裁剪，记录为后续优化项（可加最大轮数/裁剪） |
| 缺 key 导致整页不可用 | 服务端友好 error 事件 + `.env.example` 标注必填 |
| 流式中断（用户切走/新对话） | AbortSignal 取消，hook 单飞保护避免并发 |

## 十三、变更记录

| 日期 | 阶段 | 总结 |
|---|---|---|
| 2026-05-27 | 设计 | 确认接入 deepseek-v4-flash（thinking=high）、openai SDK、SSE 传输、服务端系统提示、Agent 记忆 + 新对话；mock 保留作测试/降级 |
| 2026-05-27 | 实现 | 按计划完成 7 个任务（TDD，45 测试全绿）；真实接口联调通过（单轮 + 多轮记忆改写）。联调发现并修复 openai SDK create 方法脱离 this 绑定的运行时错误（改用 bind） |
