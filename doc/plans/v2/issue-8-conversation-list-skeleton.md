# issue #8 · 侧边栏对话列表加载改骨架屏

> loop engineering 产物。target `feature/v2/main`，分支 `feature/v2/issue-8-conversation-list-skeleton`。

## 背景

侧边栏历史会话列表加载时只显示一个居中 `Spinner`（`conversation-list.tsx` 的 `items === null` 分支）。
希望改成与内容区一致的**骨架屏**占位（内容区骨架为 `src/components/ai/conversation-skeleton.tsx`）。

## 验收标准（issue 原文）

- [ ] 对话列表加载中的 loading 效果变为骨架效果
- [ ] lint / test / build 绿

## 验收假设（issue 未写全，agent 自拟）

- 「加载」仅指**首屏拉取**（`items === null`）。分页「加载更多」按钮内的 `Spinner`（line 249）是次级交互、非列表加载态，**不改**（保留其小 Spinner）。
- 骨架风格对齐既有内容区骨架 `ConversationSkeleton`：`animate-pulse` + 语义色 `bg-hairline`，`aria-hidden` 读屏跳过，符合 minimax-design-system 单色低对比占位。

## 实施

- **新增** `src/components/layout/conversation-list-skeleton.tsx`：`ConversationListSkeleton` 组件。
  - 用 `<ul className="flex flex-col gap-0.5">` 复刻真实列表容器；渲染约 6 行占位，每行 `rounded-lg px-2 py-2` 复刻会话项行几何，内含一条 `h-4 animate-pulse rounded bg-hairline` 文本条。
  - 参差固定宽度序列（非随机，避免 SSR/CSR 抖动与测试不稳）模拟标题长短。
  - 挂 `aria-hidden` + `data-testid="conversation-list-skeleton"`。
- **改** `conversation-list.tsx`：`items === null` 分支由 `<div><Spinner /></div>` 换成 `<ConversationListSkeleton />`；`Spinner` import 保留（line 249「加载更多」仍在用）。
- **新增** `conversation-list-skeleton.test.tsx`：断言渲染出 `data-testid`、带 `aria-hidden`、含多个 `.animate-pulse`（对齐既有 `conversation-skeleton.test.tsx` 风格）。

## verify（真实入口）

- `node node_modules/vitest/vitest.mjs run`（含新测试与既有 conversation-list 测试）
- `node node_modules/eslint/bin/eslint.js` 改动文件
- `node node_modules/next/dist/bin/next build`
- 视觉：dev server headless 截图明暗双主题，测量骨架行数/几何，贴 MR「需人工核验」。

## 里程碑

| 日期 | 阶段 | 一句话 |
| --- | --- | --- |
| 2026-07-16 | 实施 | 侧栏列表首屏加载由 Spinner 改骨架屏，新增独立组件 + 测试 |
