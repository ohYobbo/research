# Loop 规约公共化（datahub-research-fe 侧改动）

> loop engineering 推广到 app/ 全项目的第一步：把孵化在本仓库的协议层上移到 `app/loop/`（公共层，不做版本控制），本仓库只保留项目参数与沉淀。整体方案在对话中经用户确认（2026-07-13），此文档记录本仓库侧的落地。

## 背景与分层原则

原状态：协议（状态机/流水/护栏/沉淀）、工具（gl.py）、SOP（两个 fat skill + adversary agent）、项目参数与坑全部揉在本仓库。公共/私有按**「对什么范围成立」**拆分：

| 去向 | 内容 |
| --- | --- |
| `app/loop/`（公共） | 协议 README（含新增档位模型 S0–S3、沉淀四档路由）、`sop-issue-loop.md`、`sop-issue-loop-review.md`、`adversary.md`、`gl.py`（项目从 cwd git remote 自动解析，去硬编码 957）、公共 roadmap |
| `app/CLAUDE.md`（公共） | 豁免对账上移到规则所属层，消除"下层文件宣称覆盖上层"的仲裁倒挂 |
| 本仓库（私有） | `doc/loop-engineering/README.md` 瘦身为项目参数（GitLab id、verify 真实入口、档位 S2、项目坑）；`conventions.md`、新增 `ledger.md`；`.claude/` 下三个薄壳（只指路，内容在公共层） |

## 本仓库改动清单

1. `doc/loop-engineering/README.md`：全量规约 → 项目参数页（协议部分删除，指向公共层）。
2. `doc/loop-engineering/roadmap.md`：删除（P1 三项已随公共化落进公共 SOP/README；P2 上移公共 roadmap；issue #3 待办移入项目参数页）。
3. `doc/loop-engineering/ledger.md`：新建，回填 issue #2 一行。
4. `doc/loop-engineering/conventions.md`：仅更新头部引用（指向公共 SOP），规范内容不动。
5. `.claude/skills/issue-loop/SKILL.md`、`.claude/skills/issue-loop-review/SKILL.md`、`.claude/agents/loop-adversary.md`：fat → 薄壳（触发描述保留，正文指向公共层权威源）。
6. `scripts/loop/gl.py`：删除（权威源上移 `app/loop/gl.py`；cp-to-SCRATCH 舞步随之取消——它存在的唯一原因是脚本在仓库内会随分支切换消失）。
7. `CLAUDE.md`：「流程与文档」加一行 loop 指针。

## 验证方式

- 公共 gl.py 在本仓库 cwd 下解析出 `datahub%2Fresearch` 并成功读 issue/labels（已验，2026-07-13）。
- 行为回归：对 issue #3 打 `ready-for-agent` 后跑 `/issue-loop`，全流程应与公共化前一致（薄壳触发 → 公共 SOP → 项目参数 README 提供 verify 入口）。

## 里程碑

| 日期 | 阶段 | 一句话 |
| --- | --- | --- |
| 2026-07-13 | 公共化 | 协议/工具/SOP 上移 app/loop/，本仓库瘦身为参数层 |
