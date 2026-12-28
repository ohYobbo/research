# AI 交互主页面 — 设计文档

> 功能分支：`feature/v1/ai-interaction-page` ｜ 主分支：`feature/v1/main`

## 编辑记录

| 编辑人 | 时间 | 修改内容 |
|---|---|---|
| chenzhuo | 2026-05-26 | 初稿：单次问答 AI 交互页设计（mock 数据 + Motion 动效） |

## 1. 目标与范围

做一个类 AI 交互的主页面：中央一个输入框，用户输入并提交后，下方先**流式展示 AI 思考过程**，回答开始时思考过程**自动折叠**为「已思考 Xs」胶囊，随后**流式展示回答**（渐变打字效果）。单次问答，不保留历史。

- **数据来源**：先用 mock，但按真实流式接口形态预留，将来可零改动 UI 切换到真实大模型 API。
- **视觉**：套用本仓库 `minimax-design-system` skill（DM Sans、黑白为主 + 品牌色点缀、pill 控件、flat + 1px 边框、亮色，无暗色模式）。
- **动效**：引入 Motion（`motion/react`）做交互衔接，包含思考流式、折叠 morph、回答渐变打字。

**不在本次范围**：真实 API 接入、多轮对话与历史、登录鉴权、移动端深度适配（仅做基本响应式）。

## 2. 技术栈

Next.js 16（App Router）· React 19 · TypeScript · Tailwind CSS v4 · Motion（`motion`）· DM Sans。

## 3. 架构与目录

```
src/
├── app/
│   ├── layout.tsx        # 注入 DM Sans 字体（替换脚手架 Geist）
│   ├── globals.css       # 写入 MiniMax 设计 token；禁用脚手架自带 dark 媒体查询
│   └── page.tsx          # 路由壳（server），渲染 <AiInteraction/>
├── components/ai/
│   ├── ai-interaction.tsx   # 编排：消费 hook，按状态机渲染各区
│   ├── prompt-input.tsx     # pill 输入框 + 黑色 pill 提交按钮
│   ├── thinking-panel.tsx   # 流式思考；回答开始时折叠为「已思考 Xs」胶囊
│   ├── answer-block.tsx     # 回答区
│   └── streaming-text.tsx   # 渐变打字组件（思考与回答复用）
└── lib/ai/
    ├── types.ts          # AiEvent 类型 + AiClient 接口
    ├── mock-client.ts    # mock 实现：延时逐段 yield 思考步骤与回答
    └── use-ai-stream.ts  # hook：消费生成器，暴露交互状态
```

**设计原则**：状态/流式逻辑集中在 `use-ai-stream` + `mock-client`；组件只把状态映射成视图与动画，动画与状态解耦，便于独立测试与替换数据源。

## 4. 数据层（异步生成器接口）

核心抽象：`AiClient.askAI(prompt)` 返回一个事件异步可迭代流。

```ts
// lib/ai/types.ts
export type AiEvent =
  | { type: "thinking"; delta: string }   // 思考过程增量
  | { type: "answer"; delta: string }     // 回答增量
  | { type: "done" }                       // 结束
  | { type: "error"; message: string };    // 预留错误位

export interface AiClient {
  askAI(prompt: string, signal?: AbortSignal): AsyncIterable<AiEvent>;
}
```

- **mock 实现**：对任意输入返回固定的「3–5 条思考步骤 + 一段回答」，按延时逐段 `yield`（思考每步 ~300ms；回答按词 ~40ms）模拟流式。
- **切真实 API**：将来新增 `httpClient`，内部 `fetch('/api/ask')` 解析 SSE，把每个事件映射成同样的 `AiEvent` 流。组件与 hook 不变。

## 5. 交互状态机（单次问答）

```
idle ──submit──▶ thinking ──首个 answer 事件──▶ answering ──done──▶ done
                    │                                                  │
                    └──────────────── 再次 submit（reset）◀────────────┘
```

| 状态 | 视图 |
|---|---|
| `idle` | 居中 Hero 大标题 + 输入框；下方空 |
| `thinking` | Hero 收起、输入上移；思考面板展开并逐条流式出现，计时进行 |
| `answering` | 思考面板折叠为「已思考 Xs」胶囊；回答区渐变打字流出 |
| `done` | 回答完整呈现，光标淡出；可再次提问（清空上次结果） |
| `error` | 回答区位置显示红字错误提示（mock 不触发，仅预留） |

`use-ai-stream` 暴露：`{ status, thinking, answer, elapsedMs, ask(prompt), reset() }`。

## 6. 数据流

`PromptInput` 提交 → `ask(prompt)` → `for await (const ev of client.askAI(prompt))`：按 `ev.type` 累加 `thinking`/`answer` 文本、推进 `status`、累计 `elapsedMs` → 组件随状态重渲染。进行中 `ask` 禁止重入。

## 7. 视觉（MiniMax 设计系统）

- **字体**：DM Sans，权重 400/500/600；无暗色模式（移除脚手架 dark 媒体查询）。
- **Hero**：`hero-display`，响应式 80→56→40px，-2px 字距，`#0a0a0a`。
- **输入框**：白底 + `#e5e7eb` hairline 边框 + `rounded-full`（pill）；提交按钮黑色 pill（`#0a0a0a`/白字），禁用态 `hairline` 底 + `muted` 字。
- **思考面板**：`#f7f8fa` surface 卡片 + 16px 圆角；折叠胶囊用 pill 风格 + coral(`#ff5530`) 小圆点（思考中脉冲）。
- **回答区**：prose 风格，正文 `body-md`（16px/1.5）`#222222`。
- **整体**：flat + 1px 边框；间距用 4px 基准（区块 64–96px，卡片 24–32px）。

## 8. 动效（Motion）

统一时长 150–200ms、ease / 轻 spring。

| 场景 | 动效 |
|---|---|
| idle → thinking | Hero 向上淡出收起；输入框 `layout` 平滑上移；内容区淡入 |
| 思考流式 | 每条步骤 `AnimatePresence` + stagger 淡入上滑；coral 圆点脉冲 |
| 折叠胶囊 | 思考面板 ↔ 胶囊用共享 `layoutId` 做形态 morph，平滑收起/展开 |
| 回答渐变打字 | 按词切分，每个新词从 `opacity:0 + blur(4px) + translateY(2px)` 渐变到清晰（~200–300ms）；只动新增词；末尾闪烁光标，done 后淡出 |

**可访问性**：尊重 `prefers-reduced-motion`，开启时降级为无位移/无模糊、即时切换。

**实现**：`<StreamingText>` 封装渐显逻辑，`answer-block` 与 `thinking-panel` 复用；以词为单位用稳定 key 锚定，避免整段重渲染抖动。

## 9. 错误与边界

- 空输入（trim 后为空）禁用提交。
- 思考/回答进行中：输入框与提交按钮禁用，防重复提交。
- 数据层预留 `error` 事件与 `error` 状态，UI 预留红字提示（mock 不触发）。

## 10. 测试策略

| 层 | 用例 |
|---|---|
| `mock-client` | 事件顺序正确：若干 `thinking` → 若干 `answer` → `done`；增量拼接成完整文本 |
| `use-ai-stream` | 提交后 status 流转（idle→thinking→answering→done）；文本累加；`reset` 清空；进行中不可重入 |
| 组件 | 提交后出现思考面板；回答到达后思考折叠为胶囊；空输入时提交禁用 |

动画本身不做断言（jsdom 下不稳定），仅断言元素渲染存在性。

## 11. 风险点

| 风险 | 应对 |
|---|---|
| Motion 与 React 19 / Next 16 兼容 | 使用 `motion`（motion.dev，支持 React 19）；客户端组件内使用 |
| 渐变打字整段重渲染抖动 | 以词为单位稳定 key，仅新增词入场动画 |
| Tailwind v4 token 接入 | 在 `globals.css` 用 `@theme` 注入 MiniMax 颜色/字体变量 |
| 暗色模式串扰 | 移除脚手架 dark 媒体查询，统一亮色 |
