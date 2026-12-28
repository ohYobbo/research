# 精简版 answer_retract + 思考面板流光边框

## 背景

移除草稿-终稿分离协议（`移除草稿终稿分离协议.md`，89ca4aa）时接受了一个已知风险：工具轮流出的正文会直通前端并拼进最终回答。上线当天即复现——深研回答开头混入「我已经获取了基础信息，让我再深入搜索一下……」这类工具轮过渡语。pro 模型天然爱在调用工具前说过渡语，不需要任何写作装置触发，故该风险不可接受，需根治。

同时用户反馈：思考进行中仅有「正在思考」扫光文字，面板收起后页面视觉上像整个停住了。参考 Gemini 思考态的动态边框，给思考面板加 streaming 期间的流光描边。

## 方案

### 1. 精简版 retract（协议的一小半，无 UI 装置）

- **服务端**（`route.ts` agent loop）：恢复每轮 `contentAcc` 累积；该轮以 tool_calls 收尾且流出过正文 → 发 `{ type: "answer_retract" }`。**不**恢复 `round` 事件。上下文仍落 `content: ""`（retract 与回存互斥，两边必须对齐「用户没看到草稿」——见 `草稿与终稿分离.md` 的互斥论证，route.ts 注释同步恢复）。
- **类型**（`types.ts`）：`AiEvent` 恢复 `{ type: "answer_retract" }` 一员。
- **前端**（`use-agent.ts`）：收到 retract → 丢弃已累积正文（`acc = ""`、`setAnswer("")`），状态回 `thinking`、计时重来。保留一个 `retracted` 兜底：模型违约把终稿写在工具轮且之后不再输出时，done 时还原草稿，比留白强。**不**恢复「草稿已折叠」chip、不恢复 thinking 分段——UI 保持现状。

### 2. 思考面板流光边框

- `thinking-panel.tsx`：容器加 `relative`；`streaming` 时渲染一个 `aria-hidden` 的 `.thinking-glow` 覆盖层（`data-testid="thinking-glow"`），折叠/展开两态共用同一容器，故收起时同样有动效。
- `globals.css`：`.thinking-glow` 用 mask-composite 掏空中心只留 1.5px 边框环，`conic-gradient(from var(--tg-angle))` + `@property` 驱动角度旋转（两段品牌绿高光对称环绕，3s/圈）。
  - 颜色：浅色 `--color-brand`（#3ecf8e），深色换 `--color-brand-text`（#4ade80，深色下 brand 太暗当不了高光）。
  - **旧 iOS WebView（Safari <16.4）降级**：不支持 `@property` 时角度不插值，退化为静态绿弧——功能无损，动效由既有的呼吸圆点/ShinyText 兜着。不用「旋转超大正方形」方案：展开态思考面板高度无上限，旋转覆盖需要 vmax 级图层，GPU 内存代价过大。
  - `prefers-reduced-motion`：整个隐藏（纯装饰）。

## 测试

- `route.test.ts`：工具轮流出正文 → SSE 含 `answer_retract`；纯工具轮（无正文）→ 不发。
- `use-agent.test.ts`：① retract 丢弃草稿，终稿只含末轮正文、persist 不含草稿、状态回 thinking；② 兜底：retract 后无后续输出，done 还原草稿。
- `thinking-panel.test.tsx`：streaming 时渲染 glow 层，非 streaming 不渲染。

## 已知取舍

- 工具轮正文流出期间 status 短暂切到 answering（边框熄灭、正文闪现），retract 后回 thinking（边框恢复）——过渡语通常很短，闪现可接受，不为此恢复分轮缓冲。
- 兜底还原的场景下 elapsedMs 停留在首次 answer 捕获值，误差无碍。

## 里程碑

| 日期 | 阶段 | 总结 |
| --- | --- | --- |
| 2026-08-05 | 实施 | 服务端 retract + 前端丢弃 + 流光边框一次落地 |
