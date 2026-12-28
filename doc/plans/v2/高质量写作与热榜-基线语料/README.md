# 盲测语料

生成于 2026-07-27。before 侧是 skill 改造(`feature/v2/高质量写作与热榜` Phase 1)动工**之前**的留档;after 侧是改造后各轮。

> **2026-07-27 更新**:v1 harness 有致命缺陷——system 只注入**单个** skill,而 Phase 1 恰好把反 AI 味约束
> 蒸馏成了独立的 `anti-ai-writing`,于是 after 侧被系统性剥夺了整套约束(线上 route.ts 是注入全部 skill 的)。
> 已重建为 `offline-no-tools-v2` 并**入库为 `harness.mjs`**(v1 脚本当时没入库,前导原文已丢失)。
> 各轮语料前缀含义(before / after / after2 / after3 / after4)、评测结论与遗留项,见
> `../高质量写作与热榜-第一轮盲测报告.md`;评分 rubric 见同目录 `rubric.md`。

- **Harness**:`offline-no-tools-v1`——system = 固定前导(声明无工具可用)+ 对应 skill 的 SKILL.md 全文,user = `prompts.json` 中的固定 prompt;model `deepseek-v4-pro`,`max_tokens 8192`,temperature 默认。
- **保真度注记**:与线上链路的差异是无工具调用(xiaohongshu-write 的热笔记查询降级为 skill 自身的无数据路径)、无多轮。盲测度量的是 **skill 文本改造的质量增量**,故 after 侧必须用完全相同的 harness 与 prompts 重跑,只换 skill 文本。
- 选题设计:4 公众号 + 4 小红书;一半带一手素材、一半裸题(用于观察 Phase 1「素材挖掘硬环节」的行为差异);覆盖成稿/改写/标题三类意图。
- 文件命名:`before-<id>.md`;after 侧生成 `after-<id>.md`。
- 评审规程见主计划文档「验收」节:rubric 先定、混入真实爆款、非 DeepSeek 裁判。
