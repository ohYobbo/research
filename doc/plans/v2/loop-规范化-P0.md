# Loop 规范化 · P0

> 让 loop 更"loop engineering"的第一批（P0）：**门禁做硬 + 加一道独立判断 + 消除脚手架漂移**。
> 承接 `doc/loop-engineering/README.md`（phase1/2）。本文件为实施计划，经确认后编码。

## 目标（P0 = 3 件，各治一个已识别缺口）

| # | 优化 | 治的缺口 |
| --- | --- | --- |
| 1 | conventions #1 从"文档软规范"提到 **eslint 硬规则** | 沉淀太软 / 自改进靠自觉 |
| 2 | 两个 skill 各自内嵌的 `gl.py` 抽成**一份 committed 脚本** | 脚手架漂移（已踩过手动同步坑） |
| 3 | 交付前加一道**第一性原理 + 对抗式**独立评审子代理 | 人在关键路径 / 自审无独立性 |

做完的效果：一条**进了 verify 门禁、能自动防复发**的规范 + 一道**有独立性**的评审。这两样是后续"分级 auto-merge"能安全放手的前置。

---

## P0#1 · 硬化沉淀：eslint 规则强制 conventions #1

**规则**：禁止在 `src/lib/env/` 之外直接访问 `navigator.userAgent` / `navigator.platform`，命中即 lint error（→ verify 门禁挡，合不进去）。

**实现**（flat config `eslint.config.*`）：
- 全局加一条 `no-restricted-syntax`：
  selector `MemberExpression[object.name="navigator"][property.name=/^(userAgent|platform)$/]`，
  message「平台判定统一走 @/lib/env/platform（conventions.md #1）」。
- 对 `src/lib/env/**` 加 override 关掉该规则（util 自身要用）。

**上线前提（硬门禁的纪律）**：
1. 全仓 grep 所有 `navigator.userAgent|platform` 内联处，**逐个迁到 `lib/env`**（目前已知只有 GlassSurface，已迁；需确认无其它）。
2. 加规则后**全仓 lint 必须仍绿**（除既知基线 error），证明规则只挡违规、不误伤。
3. 回填 `conventions.md #1` 的「机器化」列为规则名（`no-restricted-syntax: navigator-in-lib-env`）。

**已知边界**：`no-restricted-syntax` 抓不到别名（`const n=navigator;n.userAgent`）或计算属性（`navigator['userAgent']`）——可接受，目的是抬高成本、挡住直写常见形态，不追求密不透风。

---

## P0#2 · 共享 `gl.py`（消除漂移）

**问题**：`issue-loop` 与 `issue-loop-review` 各在 SKILL.md 内嵌一份 gl.py，改一处易漏另一处（已发生）。

**方案**：
- 新建**唯一权威源** `scripts/loop/gl.py`，合并两份的全部函数（issue/MR/discussion/notes + `set_state`/`comment`/`reply`/`mr_note`/`actionable`/`handled_note_ids`）。
- 两个 skill 的 step 0 改为：**在任何分支切换前** `cp scripts/loop/gl.py <SCRATCH>/gl.py`，之后 import SCRATCH 副本（副本survive 分支切换，正是当初写 scratch 的原因）。
- 两个 SKILL.md 删掉内嵌的 python 源，只留"从 `scripts/loop/gl.py` 复制"的说明 + 函数清单速查。

**注**：`scripts/` 不进 eslint（scoped 到 src/）、是 python 无需测试。

---

## P0#3 · 第一性原理 + 对抗式独立评审子代理（重点）

**定位**：在 `issue-loop` 交付前（step ⑥）插入一道**独立**评审，替代原来的"自 /code-review"。独立 = 全新上下文、**不喂作者的计划/理由**，从 issue 意图自己推导，再对抗式攻击 diff。

**落地形态**：定义自定义 agent 类型 `.claude/agents/loop-adversary.md`，skill 用 `Agent(subagent_type:'loop-adversary')` 调它。工具：`Read/Grep/Glob/Bash`（可跑测试验证质疑），**无 Edit/Write**（只审不改）。

**它的操作章程（写进 agent 定义）**：
- **输入**：issue 正文（意图）、本次 diff、可读全仓；**不给**作者的 plan/辩解。
- **第一性原理**：先不看 diff，仅凭 issue + 相关代码，自己推导「这个改动必须达成什么、有哪些边界/边缘情况/验收点、正确解长什么样」。
- **对抗式**：默认 diff 是错的/不全的/不安全的，直到被证明。逐项攻击：
  ① correctness：哪些输入/状态下会失败；② completeness：漏了哪些验收点/边缘；
  ③ regression：可能打破什么既有行为；④ scope：有没有超范围乱改；
  ⑤ convention：违反 `conventions.md` 哪条。
- **输出**：`severity(blocker/major/minor) × category + 可复现失败场景（输入→错误结果）`，最严重优先。
- **纪律**：不改代码、不看辩解、拿不准默认升级为疑点。

**gate 行为（skill 侧）· 带对决上限**：

一轮 = adversary 审一次 + 作者回应一次（修，或标为分歧）。循环两个出口，先到先出：
- **收敛**：某轮 adversary 无 blocker/major → 干净，开正式 MR。
- **触顶**：达到 `ADVERSARY_MAX_ROUNDS`（默认 **3**）仍有未决 blocker/major → **升级给用户裁决**。

每轮细则：
- 只有 **blocker/major 且经核实为真** 才进循环；minor 记录不阻断。修完 blocker/major → **re-verify** → 进下一轮。
- adversary 后续轮**只审增量**（上轮问题修没修 + 修复有没有引入新问题），不从头再挑，防无限加戏。
- **卡点提前升级**（不耗满 3 轮）：同一 finding（category+位置）在作者回应后**再次出现**，或本就是**判断题分歧**（双方都站得住）→ **立刻**归入升级集，不在死结上耗轮次。
- **触顶 ≠ 放行**：升级时开 **Draft MR**（非干净）+ 描述"评审分歧/未收敛"段，附**裁决包**（每条未决 finding：adversary 论点 / 作者回应 / 逐轮变化 / 建议），issue 保持待人处理。**绝不把未决 blocker 静默当绿。**
- 用户裁决后：该结论**优先沉淀**（判断题 → 写成规范或"如何判 X"说明），让同类下次不再重打。
- 轮数与结局记入台账（P1）：需升级 = issue 质量/复杂度的信号。
- 独立性保命条款：**adversary 提的真问题，要么修、要么显式留人裁决，作者不能自己拍掉。**

**范围**：P0 只接入 `issue-loop`；`issue-loop-review` 复用同一 agent 留作后续。

---

## 文件清单

| 动作 | 文件 |
| --- | --- |
| 改 | `eslint.config.*`（加规则 + lib/env override） |
| 改 | 迁移剩余 `navigator.*` 内联处（若有）到 `src/lib/env/` |
| 改 | `doc/loop-engineering/conventions.md`（#1 机器化列回填） |
| 新增 | `scripts/loop/gl.py`（权威助手） |
| 改 | `.claude/skills/issue-loop/SKILL.md`、`issue-loop-review/SKILL.md`（改用共享 gl.py） |
| 新增 | `.claude/agents/loop-adversary.md`（评审 agent） |
| 改 | `.claude/skills/issue-loop/SKILL.md` step ⑥（调 loop-adversary + gate） |
| 改 | `doc/loop-engineering/README.md`（记录 P0 三项） |

## 边界与不做

- 不做 P1/P2（失败测试优先、台账、视觉信号、分级 auto-merge、/loop-audit、bot 账号）。
- adversary 只审不改、不 auto-merge；仍不碰 master/prod/watsons/*。
- eslint 规则不追求防别名/计算属性（见 P0#1 边界）。

## 风险点

- **规则误伤**：全仓有未迁的 `navigator.*` → 加规则后 lint 红。缓解：先迁干净再加规则，全仓 lint 绿才定稿。
- **adversary 噪声 / 无限对打**：对抗式可能过度报警或与作者反复拉锯。缓解：severity 分级（只 blocker/major 阻断）+ **对决上限 3 轮** + 卡点提前升级 + 每轮只审增量；触顶开 Draft MR 交人裁决，不静默放行。
- **独立性被架空**：作者随手驳回真问题。缓解：分歧强制留 MR，不允许静默丢弃。
- **跨分支缺文件**：issue 分支（早于基建）无 `scripts/loop/gl.py`。缓解：step 0 在切分支前 `cp` 到 SCRATCH。

## 分步任务

- [x] T1 全仓 grep `navigator.(userAgent|platform)` → 只剩 `lib/env`，无需迁移
- [x] T2 `eslint.config.mjs` 加 `no-restricted-syntax` + `lib/env` override；负向测试报错、全仓无新增 error
- [x] T3 conventions.md #1 机器化列回填规则名 + 明细补"强制/边界"
- [x] T4 新建 `scripts/loop/gl.py`；两个 skill 改用共享副本、删内嵌 python（顺带修出 individual-note 幂等 bug）
- [x] T5 新建 `.claude/agents/loop-adversary.md`（第一性原理 + 对抗式章程）
- [x] T6 issue-loop step ⑥ 接入 loop-adversary + gate（`ADVERSARY_MAX_ROUNDS=3`、只审增量、卡点/触顶开 Draft MR 交裁决）
- [x] T7 README 记录 P0；本 slice 走 feature 分支 → `--no-ff` 合 main

## 验证方式

- **P0#1**：故意在某组件写 `navigator.userAgent` → lint 报该规则 error；移回 lib/env → 绿。
- **P0#2**：改 `scripts/loop/gl.py` 一处 → 两个 skill 都生效（不再需要改两份）。
- **P0#3**：造一个"看似过 verify 但有漏洞"的小改动跑 issue-loop → adversary 应报出该漏洞并进入 gate（修或留 MR）。可与 P1 的"带失败测试的 bug"合并验。

## 里程碑

| 日期 | 阶段 | 一句话 |
| --- | --- | --- |
| 2026-07-09 | 设计 | P0 三项计划成型，含对抗式评审 agent 章程 |
