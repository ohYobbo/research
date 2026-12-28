---
name: issue-loop
description: Run the GitLab issue-driven development loop for datahub-research-fe. Triggers when the user says "跑一批 ready 的 issue" / "跑 issue loop" / "处理 issue #N" / "/issue-loop [vN]" / "process ready-for-agent issues", or otherwise asks to pick up GitLab issues labeled ready-for-agent and drive them to an MR. Runs spec → branch → plan → code↔verify → adversary review → open MR, flipping labels as a state machine. Human gate is MR review, not plan confirmation. Do NOT trigger for normal human feature development (that follows app/CLAUDE.md).
---

# Issue Loop（薄壳入口）

本文件只负责触发，内容全在公共层。执行步骤：

1. **Read 唯一权威 SOP 并严格照做**：`/data/dev3/chenzhuo/workspace/app/loop/sop-issue-loop.md`。
2. Step 0 所需的项目参数与坑：`doc/loop-engineering/README.md`；规范池：`doc/loop-engineering/conventions.md`。

协议与设计依据：`/data/dev3/chenzhuo/workspace/app/loop/README.md`（豁免对账见 `app/CLAUDE.md`）。
