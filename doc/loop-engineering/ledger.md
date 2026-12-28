# Loop 台账 · datahub-research-fe

> 每条 issue 跑完（无论成败）追一行；行格式见公共规约 `app/loop/README.md §9`。它是判断 loop 是否越跑越准、档位是否该升降的唯一事实来源。

| #issue | 日期 | verify 迭代轮数 | adversary 轮数与结局 | adversary 误报/漏报 | 是否 blocked | 人推翻几处 | 沉淀了啥 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| #2 | 2026-07（回填） | fix-it-twice 1 轮到绿 | 1 轮 · 揪出嵌套图 major · 裁决 defer→#3 | — | 否 | 0 | 无 |
| #5 | 2026-07-13 | fix-it-twice 1 轮到绿（复现测试红→改 CSS 入场→绿） | 1 轮 · NO-BLOCKERS（3 条 minor 已知悉） | — | 否 | 0 | 无（待评审；known-limitation 建议另开 issue 修 hydration） |
| #6 | 2026-07-14 | 1 轮到绿（UI 改动，非 bug 无 fix-it-twice；550/550+lint+build） | 1 轮 · major(移动端触屏不可达)+minor(渐变条落空)；minor 已修，major 依据充分rebut+MR 显式flag 待人裁 | — | 否（已合并进 test） | 0 | 无（移动端另开 #7；补做了 python playwright 明暗视觉验证） |
| #7 | 2026-07-14 | 1 轮到绿（UI 改动；550/550+lint+build+核查生成 CSS 含 @media(hover:none)） | 1 轮 · **NO-BLOCKERS**（2 条 minor 判无需修）；Playwright 桌面/移动双端实测过 | — | 否 | 0 | 无（待评审；方案 A 由 #6 defer 的 major 转 issue 而来） |
| #8 | 2026-07-16 | 1 轮到绿（UI 改动，非 bug 无 fix-it-twice；551/551+lint+build） | 1 轮 · **NO-BLOCKERS**（2 条 minor：a11y 无朗读/定高 layout shift，均属与既有骨屏惯例一致的取舍，MR 记录） | 0 / 待评审 | 否 | 0 | 无（待评审；python playwright 明暗双主题实拍 + 骨架几何测量） |
| #9 | 2026-07-16 | 多轮到绿（595/595+lint+build）。**两处只有真实验证才抓得到**：pymupdf 光栅化揪出长中文标题溢出裁切（文本层断言全绿却看不出）；真打 LLM 揪出 v4-pro 默认 thinking 吃光 max_tokens → 生成链路全哑、静默回退 | 3 轮 · R1 2 major（H2 章节被误提／无标题仍回退问题）→ **经用户裁决**改混合式（自带标题→LLM 生成→回退）；R2 3 major（包裹符单边剥离产垃圾标题／LLM 无超时可挂死导出 30min／单章节仍误提）全修；R3 **NO-BLOCKERS**（4 minor：修 2 记 2） | 0 / 待评审 | 否 | 0（另有 1 次人工裁决：定题方案选混合式） | **候选规范 2 条待确认**（见 conventions 提案）：①非流式 DeepSeek 必须显式关 thinking；②挂同步主流程的 LLM 调用必须显式 timeout+maxRetries:0 |
| #10 | 2026-08-04 | 1 轮到绿（需求非 bug，无 fix-it-twice；886/886 + lint + build，另 playwright 明暗双主题实测「只滚不点」条数 30→33）。**自造闪测已定位并修掉**（评审回环时复现捕获）：`waitFor(DOM 文字)` 只等到提交、不等 effect，假 IO 在 effect 里建 → `lastIO()` undefined，约 8 次全量里红 2 次；加 `waitForObserver()` 后全量连跑 6 次零波动。**教训：一红就判「既有闪测」是偷懒，先捕获失败用例名再下结论** | 3 轮 · R1 3 major（首页失败未停机→空列表自动翻出更早页／refresh 竞态关死 hasMore／骨架常驻假加载态）全修；**R2 揪出 R1 的代次守卫只挡住一个交叠方向、两条 major 从另一侧复活**，补游标身份双判 + 翻页 10s 超时；R3 **NO-BLOCKERS**（1 minor 判范围外） | **0 / 0**（人评审只回「同意」，未指出 adversary 漏掉的问题） | 否 | **0** | 无新规范（命中并落地既有跨项目规范 #1「同步链路必须显式限时+可降级」于翻页请求）。**MR !9 评审产出**：范围外缺口按用户要求另开 **issue #11**（首页拉取无超时 + 失败静默）；个人偏好进 memory（范围外缺口要另开 issue，别只写在 MR 里） |
