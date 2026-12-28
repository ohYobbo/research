# 停用 lint_draft 工具（默认关，env 开关可恢复）

## 背景

`lint_draft` 是 2026-07-27「高质量写作」专项 Phase 3a 上线的稿件确定性检查工具（正则扫禁用词 / 标点硬禁 / 元叙述等；2026-08-04 又扩了 `report` 结构档，见《深研排版恢复.md》）。2026-08-04 用户指示：**先禁止这个工具的使用**。

## 改法

- **注册表开关**（`src/lib/search/data-tools.ts`）：`LINT_DRAFT_TOOL.isConfigured` 改为读 `LINT_DRAFT_ENABLED === "1"`，**默认关**。关闭时 `availableDataTools` / `dataToolsForRound` 都会过滤掉它——模型看不到该工具，无需改 route。
- **skill 文本条件化**（`skills/research/SKILL.md` 交付纪律）：对 `lint_draft` 的硬引用改为条件式——有该工具时草稿走 `draft` 入参（`platform: report`），没有时自检在心里做；「一次回答只输出唯一终稿」与结构要求两条纪律不随开关变化。
- **anti-ai-writing 未动**：其成稿协议原生就有「没有 `lint_draft` 工具时同理：自检在心里做」分支，天然兼容停用态。
- **库与测试全保留**：`src/lib/writing/lint-draft.ts`（含 report 结构档）与纯函数测试原样不动，只在 `data-tools.test.ts` 补「默认停用」断言、原门控测试改为显式开开关后跑。
- `.env.example` 记录 `LINT_DRAFT_ENABLED`（默认 0）。

## 影响面（停用期间）

- 公众号标点硬禁、禁用词、元叙述、report 结构完整性都退回**仅靠 skill 文本约束**。已知风险：专项五轮盲测证明模型对正则可判定规则的自查召回率≈0（标点违规 154/59/126/61/123 次而自报全过），深研排版的结构要求纯文本版也被 E2E 证明无效——质量可能回退，属本次停用的已知代价。
- 「草稿不贴给用户、只出唯一终稿」的交付纪律仍由 skill 文本维持，草稿与终稿分离的前后端协议（round / answer_retract）不受影响。

## 恢复方式

部署环境设 `LINT_DRAFT_ENABLED=1` 即恢复，无需改代码；恢复后 research / anti-ai-writing 的条件分支自动回到走工具的路径。

## 里程碑

| 日期 | 阶段 | 总结 |
| --- | --- | --- |
| 2026-08-04 | 停用上线 | isConfigured 环境开关（默认关）+ skill 引用条件化，测试全绿 |
