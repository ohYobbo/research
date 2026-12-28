# issue #4 — 新会话生成后顶栏「分享 / 导出PDF」按钮不出现（需刷新）

- 分支：`feature/v2/issue-4-top-action-buttons`
- 来源：GitLab issue #4（`ready-for-agent`）

## 问题

用新聊天创建对话，首答生成完成、URL 已升级为 `/c/{id}` 后，顶栏仍不显示「分享」「导出PDF」按钮，必须刷新页面才出现。

## 根因

顶栏（`main-shell.tsx`）按 `meta` 是否非空来渲染 `ExportButton` / `ShareButton`；`meta` 由主聊天区 `AiInteraction` 通过 `setMeta` 登记。

登记 meta 的门槛是 `ownedId`：

```ts
const ownedId = fork ? null : (seed?.id ?? null);   // 修复前
```

`ownedId` 只读**挂载时的 `seed.id`**。新会话挂载时 `seed` 为 `undefined`，故 `ownedId` 在整个实例生命周期恒为 `null`。而新会话首存的设计刻意**不 remount**（`attachSavedId` 只升级 URL，保住刚流式生成的回答），真实会话 id 只写进了 `conversationIdRef`（ref，改动不触发重渲）。于是 `setMeta(null)` 一直生效，按钮不出现——只有刷新后 `/c/{id}` 的 SSR seed 带上 id，`ownedId` 才非空，这正是「刷新才出现」的表现。

## 修复

把「已落库会话 id」从纯 ref 提升为**响应式 state**，首存成功后驱动 `ownedId` 更新（`src/components/ai/ai-interaction.tsx`）：

1. 新增 `persistedId` state，初值 `fork ? null : (seed?.id ?? null)`——已载入的自有会话开局即有值（行为不变），新会话开局为 `null`。
2. `handleTurnComplete` 首存成功后 `setPersistedId(saved.id)`，与既有的 `conversationIdRef` / `persistedRef` 回写并列。
3. `ownedId` 改读 `persistedId`（`fork` 仍恒为 `null`，分享视图行为不变）。

首存完成 → `persistedId` 升级 → `ownedId` 非空，且此时首答已 `done`（`shareTurn` 非空）→ 登记 meta → 顶栏按钮即时出现，无需刷新。

## 边界 / 不回归

- **已载入会话（刷新 /c/{id}）**：`persistedId` 开局即 `seed.id`，按钮照旧立即显示；续问时 `setPersistedId(同一 id)` 值不变，React 自动 bail 不额外重渲。
- **分享视图 / fork**：`ownedId = fork ? null` 门禁不变，分享页仍不显示自有会话按钮。
- 未新增网络/存储副作用，只把已有的 id 回写多镜像一份到 state。

## 验收

- [x] 新对话首答生成后出现分享和导出PDF按钮，两条护栏：
  - `ai-interaction.test.tsx`：首答落库后 `meta` 由 `no-meta` → `conv-1`（修复前该断言超时失败）
  - `main-shell.test.tsx`：登记 meta 后顶栏真实渲染出「分享」「导出 PDF」按钮（直接对应 issue 字面验收）
- [x] 全量单测 547 passed
- [x] tsc --noEmit 干净、`next build --webpack` 成功、改动文件 lint 0 error

## 需人工核验（交互类）

单测用探针断言 meta 已登记，但「按钮在真实页面即时渲染、点击可分享/导出」仍建议在浏览器手动过一遍新建对话流程确认。
