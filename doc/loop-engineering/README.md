# Loop Engineering · datahub-research-fe 项目参数

> 协议层（状态机 / 流水 / 硬护栏 / 豁免对账 / 沉淀路由 / 档位模型）见公共规约 **`app/loop/README.md`**；执行 SOP 见 `app/loop/sop-issue-loop.md` 与 `app/loop/sop-issue-loop-review.md`。本文件只记**本项目**的参数与坑，是 loop 每轮 Step 0 必读。
> 本项目是 loop engineering 的孵化地；规约于 2026-07-13 公共化上移（原全量 README、roadmap、`scripts/loop/gl.py`、fat skills 同步移除/替换为薄壳）。

## 参数

| 项 | 值 |
| --- | --- |
| GitLab | `git.addnewer.com` / `datahub/research`（id 957） |
| 档位 | **S2**（vitest 55+ 测试文件 + eslint + next build） |
| 当前活跃版本 | v2（`feature/v2/main`） |
| 状态标签 ×5 | 已建（ready-for-agent / agent-wip / agent-review / agent-revising / agent-blocked） |

## verify（内容）

```bash
node_modules/.bin/vitest run           # 测试（全绿目标）；npm test 同效
node_modules/.bin/eslint <改动文件>    # lint 改动文件（仓库基线另有既存告警，别扩范围）
node_modules/.bin/next build           # 构建；npm run build 同效
```

- 调用形态属**机器层**：机器特有的坑与修法见规则库 `machines/<主机名>.md`，本文件不记。
- 能过就再用 `/verify` skill 驱动真实流程观察行为。

## 项目坑（loop 会踩的）

- 闪测已治理（放宽到 5s，`doc/plans/v2/闪测治理.md`）：全量红先**单跑失败文件**再下结论，别一红就判定坏了。
- UI 改动遵循项目 skill **minimax-design-system**。
- 数据层 `src/lib/history/`、`documents/` 存在 client 与 `.server` 双份实现，改动要两份同步。
- 视觉类验收（CSS/渲染）verify 证明不了"看起来对不对"，MR 描述标「⚠️ 需人工核验」交给评审。
- 部署分支 `test` 与 `feature/v2/main` 的有意差异（F5 drift 核对时豁免，`loop/drift.py`）：`next.config.ts` 多 `output:"standalone"`；`.gitlab-ci.yml` 仅存在于 test。**依赖锁必须一致**，锁漂移即警报（2026-07-21 首查一致 ✅）。

## 沉淀

- 规范池：`conventions.md`（#1 平台判定已机器化为 eslint `no-restricted-syntax`）。
- 台账：`ledger.md`（每 run 一行，格式见公共规约 §9）。

## 挂起的 loop 待办

- **issue #3** 嵌套在 `**/*/~~` 内的行内图片仍丢（issue #2 的 adversary 揪出、裁决 defer）——未打 `ready-for-agent`，需要时打标签即可让 loop 接手。（原挂此处的 #7 已于 2026-07-14 按方案 A 跑完，见 ledger。）
- **issue #11** 侧栏会话列表首页拉取无超时预算 + 失败静默（#10 的 adversary 揪出、判范围外，MR !9 评审时经用户确认另开）——同样未打 `ready-for-agent`。
