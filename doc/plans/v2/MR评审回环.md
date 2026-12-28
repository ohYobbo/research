# Phase 2 · MR 评审回环（/issue-loop-review）

> loop engineering 的第二半：把「你在 MR 里的 comment/discussion → 我改 → 沉淀你的偏好/规范」闭环起来。
> 承接 `doc/loop-engineering/README.md`（phase 1：issue→MR）。本文件为**实施计划**，经确认后编码。

## 1. 背景与目标

phase 1 把 issue 跑到 MR 后就停了，人工 gate（MR 评审）产生的反馈没有回流。phase 2 补上：拉 MR 未解决 discussion → 逐条处理（改代码 / 回复 / 需决策留待）→ re-verify → push 更新 MR → **把可复用的偏好/规范沉淀到正确的地方**，让 loop 越跑越准。

**核心不是"照评论改代码"，而是让重复反馈收敛成护栏**——一条被指出的规范，最终变成 lint 规则或文档条目，而不是靠记忆。

## 2. 设计决策（brainstorm 结论）

| 维度 | 决策 |
| --- | --- |
| 触发 | **独立 skill** `/issue-loop-review <MR-iid>`（或「处理 MR !N 的评审」），与 phase 1 分开 |
| 沉淀粒度 | **分级**：一次性修改直接改；个人协作偏好自动进 memory；**团队级规范先问你再落** |
| 规范去向 | 人读规范落 `doc/loop-engineering/conventions.md`；**能机器化的升级成 eslint 规则**进 verify 门禁 |
| discussion resolve | 我只**回复+改，不点 resolved**；线程留 open，你确认后自己 resolve |

## 3. 标签状态机变化

在 phase 1 状态机上加一档 `agent-revising`：

```
... agent-review  ←→  agent-revising
      （待你评审）      （我在处理你的评审意见）
```

- `/issue-loop-review` 开工：关联 issue `agent-review` → `agent-revising`。
- 处理完 push 更新 MR：`agent-revising` → `agent-review`（球回到你手里再评审）。
- 需新建标签 `agent-revising`（一次性）。

## 4. 触发与整体流程（SOP 骨架）

`/issue-loop-review <MR-iid>`：

```
① 取    拉 MR（源/目标分支、state）+ 未解决 discussions
② 切    checkout MR 源分支（feature/vK/issue-N-slug）并 pull；关联 issue → agent-revising
③ 逐条  对每条"待我处理"的 discussion：判类 → 改/回复 → 不 resolve
④ 环    全部改完后 re-verify（lint 改动文件 + test + build，直调真实入口）
⑤ 交    commit → push 同一源分支（自动更新 MR）→ issue 回 agent-review
⑥ 沉淀  个人偏好落 memory（自动）；团队规范先问、确认后落 conventions.md(+eslint)
⑦ 汇总  逐条结果表 + verify + 沉淀清单 + 提醒你 re-review & resolve
```

## 5. discussion 分类与处理（两个正交维度）

对每条待处理 discussion，同时判两个维度：

**A. 动作维度（这条要我干什么）**
- **代码修改**：明确的改动要求 → 改代码，回复说明改了什么。
- **问题/讨论**：在问为什么 / 要解释 → 回复解答，通常无代码改动。
- **需决策/取舍**：涉及我不能替你定的取舍（如 MR !1 的「macOS 保不保留折射」）→ 回复给出选项与权衡，**不改**，线程留 open 等你拍。你回复决策后，该条转为"代码修改"处理。

**B. 沉淀维度（这条有没有可复用价值）**——见第 6 节，与 A 独立判定。

## 6. 沉淀机制（三档，最关键）

| 档 | 判据 | 去向 | 是否先问 |
| --- | --- | --- | --- |
| 一次性 | 只针对这处代码 | 改完即止，不沉淀 | 否 |
| 个人协作偏好 | "我希望你以后这样跟我干活"（描述/commit/交互风格等） | **memory**（`feedback` 类，带 Why/How to apply） | 否（自动） |
| 团队级代码规范 | "代码就该这样写"，对所有未来 issue 成立 | **`doc/loop-engineering/conventions.md`**，能机器化再加 **eslint 规则** | **是（先问你）** |

**conventions.md 结构**（新建，`/issue-loop*` 每轮读）：

```markdown
# datahub-research-fe 沉淀规范（loop 反馈收敛而来）
| # | 规范 | 来源 | 日期 | 机器化 |
|---|------|------|------|--------|
| 1 | 数据层 client/.server 双份同步 | MR !3 | 2026-07-xx | eslint 规则 xxx |
```

**eslint 升级路径**（团队规范可机器化时）：
- 简单模式优先用内置规则（`no-restricted-syntax` / `no-restricted-imports` 等）写进 `eslint.config`；复杂的才考虑本地自定义规则。
- 加规则 = 改 verify 门禁，**必须**：先问你 → 加规则 → **对全仓跑一次 lint 确认新规则确实抓到目标、且不误伤既有绿代码** → 再定稿。
- conventions.md 里该条标注对应 eslint 规则名；已机器化的规范人读文档仍保留（说明"为什么"）。

## 7. GitLab API 要点

- 列 discussion：`GET /projects/957/merge_requests/<iid>/discussions`；每条含 `notes[]`，note 有 `body/author/system/resolvable/resolved/position`。
- 回复：`POST .../discussions/<discussion_id>/notes`（body）。
- **不调 resolve**（`PUT ...?resolved=true` 不用）——resolve 归你。
- **身份坑**：PAT 是你本人账号（`chenzhuo`），我的回复也署名 `chenzhuo`，**无法靠 author 区分"我 vs 你"** → 我的回复一律 **`🤖` 前缀**，用它当判别符（沿用 phase 1）。
- 扩展 phase 1 的 `gl.py` 助手，加：`mr(iid)`、`discussions(iid)`、`reply(iid, disc_id, body)`。

## 8. 幂等 / 重入（避免重复处理）

- "待我处理"的 discussion = `resolvable==true && resolved==false && 非 system && 最新一条 note 不以 🤖 开头`。
  - 最新是 🤖（我的回复）→ 已处理、等你，跳过。
  - 最新是你的话（新评论或对我回复的追问）→ 处理。
- 这样同一 MR 反复 `/issue-loop-review` 只推进未闭合的来回，不重复劳动。

## 9. verify（复用 phase 1）

改完后跑，直调真实入口（`.bin` shim 坏）：
`node node_modules/vitest/vitest.mjs run`、`node node_modules/eslint/bin/eslint.js <改动文件>`、`node node_modules/next/dist/bin/next build`。红且修不动 → 在相关 discussion 回复失败摘要，issue 标 `agent-blocked`。

## 10. 边界与不做

- 不自动 merge MR（合并永远是你评审后的动作）。
- 不自动 resolve discussion。
- 不碰 master/prod/watsons/*；只更新 MR 源分支。
- 不擅自改 CLAUDE.md（团队规范走 conventions.md；确需进 CLAUDE.md 也先问）。
- 不顺手修与评论无关的代码（scope 纪律同 phase 1）。

## 11. 风险点

- **误判沉淀档**：把一次性当成规范去改 CLAUDE.md/加 lint。缓解：团队级一律先问；拿不准就降级为"回复确认"。
- **eslint 规则误伤**：新规则打红既有绿代码。缓解：加规则后全仓 lint 必须仍绿（除既知基线）才定稿。
- **身份混淆**：🤖 前缀是唯一判别符，若我漏加前缀会重复处理。缓解：回复统一走 `gl.reply` 且强制拼前缀。
- **决策类死循环**：需你拍的线程留 open，不反复戳。

## 12. 分步实施任务

- [x] T1 建标签 `agent-revising`（id 88）
- [x] T2 扩展 `gl.py` 助手：`mr()` / `discussions()` / `reply()`（已内嵌 review skill）
- [x] T3 新建 skill `.claude/skills/issue-loop-review/SKILL.md`
- [x] T4 新建 `doc/loop-engineering/conventions.md`（空表头 + 用法说明）
- [x] T5 `doc/loop-engineering/README.md` 补 phase 2 段落 + 状态机加 `agent-revising`
- [x] T6 memory 沉淀模板写进 review skill 的沉淀章节
- [ ] T7 用 MR !1 真跑一次冒烟（见 §13）——**待你在 MR !1 留 2 条评论后跑 `/issue-loop-review 1`**

## 13. 验证方式

用 **MR !1** 端到端验一次：
1. 你在 MR !1 留 2 条不同性质的 comment，例如：
   - 一条代码修改类（如"这里注释精简成一行"）；
   - 一条规范类（如"以后浏览器判定统一抽个 util，别散在组件里"）。
2. 跑 `/issue-loop-review 1`：应拉到这 2 条 → 代码类改+回复、规范类**先问你**是否沉淀 → re-verify 绿 → push 更新 MR → issue 回 `agent-review`。
3. 检查：MR 有新 commit；两条线程各有 🤖 回复且仍 open；若你同意规范沉淀，`conventions.md` 多一行、（如可机器化）eslint 多一条规则且全仓仍绿。
4. 再跑一次 `/issue-loop-review 1`：应识别两条最新都是 🤖、判为"已处理等你"，**不重复改**。

## 14. 里程碑

| 日期 | 阶段 | 一句话 |
| --- | --- | --- |
| 2026-07-09 | 设计 | brainstorm 收敛 4 决策，出本计划 |
