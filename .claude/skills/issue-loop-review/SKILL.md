---
name: issue-loop-review
description: Run the MR review feedback loop for datahub-research-fe (loop engineering phase 2). Triggers when the user says "处理 MR !N 的评审" / "/issue-loop-review N" / "跑一下 MR 评审回环" / "address the review comments on MR N", or otherwise asks to pick up review comments/discussions on a merge request opened by /issue-loop and revise accordingly. For each unresolved discussion: revises code / replies / leaves decision threads open, re-verifies, pushes to update the MR, and sediments durable preferences. Does NOT resolve discussions (that stays with the human) and does NOT auto-merge. Do NOT trigger for opening new issues (that's the issue-loop skill).
---

# Issue Loop · Review 回环（薄壳入口）

本文件只负责触发，内容全在公共层。执行步骤：

1. **Read 唯一权威 SOP 并严格照做**：`/data/dev3/chenzhuo/workspace/app/loop/sop-issue-loop-review.md`。
2. Step 0 所需的项目参数与坑：`doc/loop-engineering/README.md`；规范池：`doc/loop-engineering/conventions.md`。

协议与设计依据：`/data/dev3/chenzhuo/workspace/app/loop/README.md`。
