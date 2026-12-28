# issue #6 · 侧边栏对话信息展示优化（hover 才出操作按钮，不占位）

> loop engineering 自动流产出。target：`feature/v2/main`。视觉正确性交 MR 人工核验。

## 问题

侧边栏会话列表每行现为 `flex`：`<Link>标题</Link>` + 重命名按钮 + 删除按钮。两个 `size-7 shrink-0` 按钮**始终在流内**，仅用 `opacity-0` / `group-hover:opacity-100` 控制可见性——即静止态也占着约 `2×28px + gap` 的横向空间，标题被挤窄、提前截断。

## 目标（issue 验收标准）

- 静止（不 hover）：重命名/删除**不占位**，标题整行展示、超出省略。
- hover：沿用当前 hover 样式（右侧淡入两个图标按钮）。
- 效果对齐 ChatGPT（tail 渐变遮罩，标题不因 hover 回流跳动）。
- 单测通过、lint 与 build 绿。

## 方案（仅改 `src/components/layout/conversation-list.tsx`）

把操作区从**流内**改为**绝对定位覆盖右侧**，静止态不参与布局、`opacity-0`；hover 才淡入：

- 行容器加 `relative`；`<Link>` 保持 `flex-1 min-w-0 truncate`，静止态即占满整行（右内边距沿用 `px-2`）。
- 新增操作区 `div`：`absolute inset-y-0 right-0`，内含两个按钮（`aria-label` 与 icon 不变）。
  - 静止：`opacity-0 pointer-events-none`；hover：`group-hover:opacity-100 group-hover:pointer-events-auto`。
  - 键盘可达：`focus-within:opacity-100 focus-within:pointer-events-auto`（等价替换原按钮各自的 `focus-visible:opacity-100`）；行容器加 `focus-within:bg-hairline`，使键盘聚焦时行底色与渐变目标色一致。
  - ChatGPT 式 tail 渐变遮罩：`bg-gradient-to-l from-hairline from-70% to-transparent` + 左侧 `pl-8` 让标题尾部淡出到行底色。按钮可见时行底色恒为 `hairline`（active 行本就是 `bg-hairline`，非 active 行 `hover:bg-hairline`），故渐变目标固定 `hairline`、始终吻合。
- 按钮自身样式（`size-7`、`hover:bg-canvas hover:text-ink` / `hover:text-danger`）不变，只是从流内移进绝对定位容器。

### 为何不用「hidden→group-hover:flex」回流方案

那样 hover 时按钮重新入流会把标题挤短，产生可见的文字跳动/回流，非 ChatGPT 观感。绝对定位 + 渐变遮罩保证标题始终整行、无回流。

## 验证

- `node node_modules/vitest/vitest.mjs run src/components/layout/conversation-list.test.tsx`（含全量）——既有交互测试（重命名/删除/高亮/加载更多）须保持绿。
- `node node_modules/eslint/bin/eslint.js src/components/layout/conversation-list.tsx`。
- `node node_modules/next/dist/bin/next build`。
- 视觉（静止不占位 / hover 淡入 / 渐变遮罩 / 深浅色）：jsdom 无布局，证明不了「看起来对不对」，MR 描述标 **⚠️ 需人工核验**。

## 里程碑

| 日期 | 阶段 | 一句话 |
| --- | --- | --- |
| 2026-07-14 | 实现 | 操作区改绝对定位覆盖 + tail 渐变，静止不占位、hover 淡入 |
