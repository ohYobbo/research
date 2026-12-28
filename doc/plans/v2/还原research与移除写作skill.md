# 还原 research 旧版 + 移除写作质量装置（anti-ai-writing / lint_draft / writer）+ 思考不分段

## 背景

7 月底以来的「高质量写作」装置（anti-ai-writing 蒸馏、lint_draft 确定性检查、草稿-终稿分离的多轮流程）把深研链路也卷了进去，带来排版扁平化、思考分多段、长篇草稿走工具通道等副作用。2026-08-04/05 经两轮试验（先停用 lint_draft 观察）后用户决定整体回退：**research 还原到 6 月旧副本，写作质量装置整体移除，思考过程恢复为连续一块**。

## 改动

### skills（运行时 AI 技能库）

- `research/SKILL.md`：**整文件还原到 `3bd79cc`**（2026-06-01 版，即 6-12 旧版好答案所用的「原始副本」）——去掉 7-31 之后叠加的表达层规定、结构要求、交付纪律与 lint 引用。
- `anti-ai-writing/`、`writer/`：**目录删除**（不再出现在 catalog，模型不可加载）。
- `xiaohongshu-write/`：保留；摘掉「必须同轮加载 anti-ai-writing」的配套加载段与自检环节里对它的引用，自检收敛为自含的「营销号腔」核对。
- `trend-research/`：保留；写作衔接一节删去 writer 与 anti-ai-writing 两行，只剩小红书路径。

### 代码

- `src/lib/writing/`（lint-draft.ts + 测试）**整目录删除**；`data-tools.ts` 移除 `LINT_DRAFT_TOOL` 注册与相关常量、import；`.env.example` 删除 `LINT_DRAFT_ENABLED` / `LINT_DRAFT_MAX_CALLS`。
- `search_gzh_hot_articles`（公众号对标工具）**代码保留**：`requiredSkill: "writer"` 指向的目录已删，catalog 过滤使其自然休眠，将来恢复 writer 目录即复活；route 的门控测试用的是 mock catalog，不受影响。
- `ThinkingPanel`（`src/components/ai/thinking-panel.tsx`）：删除逐段折叠（ThinkingSegment / 段预览 / 展开覆盖状态），多轮思考**合并为一块连续文本**渲染（空白轮次跳过）。`rounds` prop 形状与上游 use-agent / route 的 round 协议不变——分段只是不再体现在展示层。

### 保留不动

- 草稿-终稿分离的服务端协议（round / answer_retract / `content: ""` 落上下文）与 use-agent 处理：与 skill 无关的通用 agent-loop 机制，lint 移除后 retract 场景自然罕见。
- `xiaohongshu-write`、`trend-research`、`fp-thinking` 三个 skill 及热榜 / 小红书 / 公众号数据工具。

## 影响

- 深研回到 6 月旧版行为：模型（deepseek-v4-pro）默认排版本就丰富（受控实验：裸基线 46 表格行 / 104 处加粗），不再被 lint 重写环节拉扁。
- 公众号长文写作能力（writer 人设与方法论）下线；小红书写作保留但不再有表达层硬约束与确定性检查。
- 前端思考面板不再分「第 N 段」，多轮推理连续展示，默认展开态与折叠胶囊行为不变。

## 里程碑

| 日期 | 阶段 | 总结 |
| --- | --- | --- |
| 2026-08-05 | 回退上线 | research 还原 3bd79cc；anti-ai-writing / writer / lint_draft 移除；思考合并展示；测试全绿 |
