# 流式渲染 memo 收敛

> 分支：`feature/v2/流式渲染memo收敛`
> 背景：P2 待办（`doc/待办事项.md`）。全仓组件零 `React.memo`，流式每 token 重渲染整棵交互树——PromptInput 的 GlassSurface SVG 滤镜树、QuestionHeader 扫光气泡、ThinkingPanel 折叠面板全部陪跑。

## 改动面

- **三组件 memo 化**（`prompt-input.tsx` / `question-header.tsx` / `thinking-panel.tsx`）：`export const X = memo(function X(){...})`，导出名与 props API 不变。
- **props 引用稳定化**（`ai-interaction.tsx`）：`handleSubmit`、`onToggle`（思考面板折叠）转 `useCallback`——其余 props（`send`/`stop` 来自 useAgent 的空依赖 useCallback、attachments/skills 等 state 引用、`elapsedMs` 仅在首个 answer token 写一次）本就稳定，补齐这两个内联回调后 memo 才不被击穿。

## 效果边界

- 回答阶段：每 token 只重渲染 AnswerBlock（+ 无法避免的 TurnPager children 透传）；输入框 SVG 滤镜树、问题气泡、思考面板全部跳过。
- 思考阶段：ThinkingPanel 因 text 增长本就要重渲染，属预期工作面。

## 测试要点

- 三个组件测试补 memo 回归守卫（`$$typeof === Symbol.for("react.memo")`），防后人无感移除。

## 变更记录

| 日期 | 阶段 | 总结 |
| --- | --- | --- |
| 2026-07-03 | 一次落地 | 三组件 memo + 两回调 useCallback，42 例全过 |
