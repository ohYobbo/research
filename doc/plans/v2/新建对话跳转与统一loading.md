# 修复：新建对话不跳转 + 统一 loading 动效

> 分支：`feature/v2/新建对话跳转与统一loading`（从 `feature/v2/main` 检出，独立 worktree）
> 背景：另一 session 正在同仓 `feature/v2/导出PPT-PDF` 上开发，本分支刻意收敛改动面、优先新增文件，降低回合并冲突。

本次解决两个各自独立的问题：

1. **新建对话回答生成 id 后，再点「新聊天」页面不重置（看似不跳转）**
2. **加载/上传态只有文字、没有动效**——引入统一 `Spinner`，把项目里各处「加载中/上传中/登录中」文字态统一换成动效

---

## 一、新建对话不跳转（active-conversation-context.tsx）

### 根因

会话视图用 `view.key` 作为 `AiInteraction` 的 React key，key 变化才 remount、清空上一轮问答。

- 全新会话：`initView(undefined)` → `{ key: "new", id: null }`。
- 首答落库：`attachSavedId(id)` **刻意保留 key 不变**（`{ ...cur, id }` → `{ key: "new", id: X }`），避免 remount 丢掉刚流式生成的回答。
- 再点「新聊天」：`newConversation()` 走 `initView(undefined)` → 又得到 `{ key: "new", id: null }`。

**key 前后都是字面量 `"new"` → React 判定同一实例、不 remount** → `AiInteraction` 内部 `useAgent` 仍持有上一条会话的问答，URL 已回 `/` 但内容没重置，表现为「点新聊天没反应/不跳转」。

> 注：从**已有会话**（key = 会话 id，如 `"c1"`）点新聊天不受影响——key 从 `"c1"`→`"new"` 会变，能正常 remount。Bug 只发生在「刚新建并首存的那条会话」上，即 key 恰好为 `"new"` 的场景。

### 修复

`newConversation` 在「会话内容面重置回空态」时，不复用 `initView` 的固定 `"new"`，改为**每次生成全新 key** 强制 remount：

- 新增单调自增计数 `newSeqRef`，重置时 `commit({ key: \`new-${++newSeqRef.current}\`, id: null, status: "live" })`，并 `loadSeqRef.current++` 取消在途取数（与 `initView` 语义一致）。
- 保留原有三条前置逻辑不动：①「已在空态」guard（`cur.id === null` 时仍 no-op，不多押历史项）；② `finishBeforeSwitch()` 收尾在途流式；③ 非内容面（如停在分享页）回退 `router.push("/")`。
- `attachSavedId` 维持原样（继续靠「保留 key」实现首存不重挂）——两者协作：首存不重挂、新建才重挂。

**只改 `newConversation` 一处**，不动 `initView`：经推演，唯一能让「key=`new` 且带内容的 `AiInteraction`」存活的时机是「刚首存那条会话」，此时 URL 已被 `replaceState` 成 `/c/X`、历史里没有可回退到的 `/`，故浏览器前进后退经 `initView(undefined)` 复用 `"new"` 的路径不可达，无需一并改（也少一次每次进首页的多余 remount）。

### 回归测试

`active-conversation-context.test.tsx` 现有用例（从 `seedId:"c1"` 起）继续通过；新增一条**复现 key 碰撞**的用例：Harness 额外暴露 `view.key` 与 `attachSavedId`，走 `initView(undefined)` → `attachSavedId("c1")` → 点新会话，断言 `view.key` 由 `"new"` 变为新值（证明会 remount）、`view.id` 归 `null`、`push` 未被调用。

---

## 二、统一 loading 动效

### 新增：`src/components/ui/spinner.tsx`

单色、扁平，沿用 `prompt-input.tsx` 既有的 `Loader2 + animate-spin` 事实约定；默认 `text-steel`。

| prop | 说明 |
| --- | --- |
| `size?` | 图标 px，默认 16 |
| `label?` | 传入则图标右侧显示文案（`text-sm`）；不传则渲染 `sr-only`「加载中」保无障碍 |
| `className?` | 覆盖外观（默认 `text-steel`）；如深色按钮上可传别的前景色 |

结构：`<span role="status" class="inline-flex items-center gap-2 {className}"><Loader2 class="animate-spin" aria-hidden/>{label 或 sr-only}</span>`。
> 说明：不做旋转 spinner 进入流式高频重渲区（`skill-chips` 已注明 transform 动画会亚像素抖动）——本组件只用于非流式的加载占位/按钮态，安全。

### 替换点（全部同类文案统一）

- **占位加载态 → 居中 icon-only `Spinner`**（替换整行「加载中……」文字）：
  - `conversation-list.tsx` 会话列表加载
  - `documents-panel.tsx` 文档列表加载
  - `share-button.tsx` 「管理我的分享」列表加载
- **按钮动作态 → `Spinner` + 简短动词**：
  - `documents-panel.tsx` 上传按钮：`上传中…` 时以 `<Spinner label="上传中…" />` 取代静态 Upload 图标+文字
  - `conversation-list.tsx` 「加载更多」：加载中显示 `<Spinner label="加载中" />`
  - `login-form.tsx` 登录按钮：`<Spinner label="登录中" />`（**保留「登录中」文字**，满足既有测试对 textContent 的断言；深色/禁用底色下沿用默认 steel，可读）

### 不动的相关态（避免过度改动/误伤）

- `documents-panel.tsx` 单篇文档「处理中…」`StatusBadge`：是**逐条状态标签**（与 error/段数并列的文字态），非「加载中」占位，保持文字。
- `conversation-skeleton.tsx` 内容区骨架：会话切换/直链的成体系骨架占位，非「加载中」文字，保留。
- `prompt-input.tsx` 附件 `uploading` 的 `Loader2`：已是同款动效，可选后续统一到 `Spinner`，本次不强改（属另一分支热点区，避冲突）。

---

## 改动文件清单

| 文件 | 改动 |
| --- | --- |
| `src/components/ui/spinner.tsx` | **新增** 统一 Spinner |
| `src/components/layout/active-conversation-context.tsx` | 新增 `newSeqRef`；`newConversation` 用全新 key 重置 |
| `src/components/layout/active-conversation-context.test.tsx` | 新增 key 碰撞回归用例；Harness 暴露 `key`/`attachSavedId` |
| `src/components/layout/conversation-list.tsx` | 列表加载 / 加载更多 换 Spinner |
| `src/components/documents/documents-panel.tsx` | 上传按钮 / 文档列表加载 换 Spinner |
| `src/components/layout/share-button.tsx` | 分享列表加载 换 Spinner |
| `src/components/auth/login-form.tsx` | 登录按钮加 Spinner（留字） |

## 验证

- `npm test`（重点：`active-conversation-context`、`documents-panel`、`conversation-list`、`login-form`、`share-button`、`main-shell`）
- `npm run lint`
- 手动：新建对话→提问出 id→点新聊天，确认回空态；打开文档库上传/看列表加载、会话列表加载、分享管理、登录，确认均为动效

## 里程碑

| 日期 | 阶段 | 一句话 |
| --- | --- | --- |
| 2026-07-07 | 计划 | 定两处修复方案与统一 Spinner 范围，待确认 |
