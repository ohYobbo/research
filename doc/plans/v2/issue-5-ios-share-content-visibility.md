# issue #5 · 低版本 iOS（微信）分享内容完全不显示

> loop engineering 自动流产出。分支 `feature/v2/issue-5-ios-share-content-visibility`；target `feature/v2/main`。

## 问题

分享链接在**某些 iOS 机型的微信内置浏览器**打开时，页面外壳（顶栏「深入分析 - AiHead」、「你正在查看分享的问答…」提示条、底部输入框）**能正常显示**，唯独**中间的问答正文区完全空白**（截图见 issue）。

## 根因（已实证，非猜测）

1. **正文其实已服务端渲染进 HTML**：`curl` 线上分享页，SSR HTML 里 `answer-block` / `streaming-markdown` 内含完整文章（`<h2>`、全部 `<p>`、`<hr>`）。内容不是没渲染，是**被藏起来了**。
2. **藏它的是 Framer Motion 的入场初态**：问答内容路径上三处 `motion.div` 都写了 `initial={{ opacity: 0, y: … }}`，SSR 出来就是 `style="opacity:0;transform:translateY(…)"`。正常浏览器由客户端 JS（Framer Motion）把 opacity 动画到 1 才可见。
   - `turn-pager.tsx` 内层 `motion.div key={index}`（`translateY(40px)`，**包住整轮问答**，是总闸）
   - `question-header.tsx`（提问气泡，`translateY(8px)`）
   - `answer-block.tsx`（回答正文，`translateY(8px)`）
   页面外壳没有这层 opacity 门，所以外壳可见、正文不可见——与截图完全吻合。
3. **为什么"某些 iOS 机型"的客户端 JS 不跑**：首屏 chunk 里含 **lookbehind 正则**（`(?<=` / `(?<!`），来自打进初始包的 `marked`（经 mermaid）与 `oniguruma-to-es`（shiki 语法高亮，经 `@streamdown/code`）。lookbehind 在 **iOS Safari < 16.4**（2023-03 才支持）是**解析期 SyntaxError**——整块 chunk 解析失败、**hydration 直接夭折**。iPhone 6s/7/SE1 等停留在 iOS 15 的机型即命中「某些机型」。
4. 结果：hydration 死 → 那三层 `opacity:0` 永不被还原 → SSR 出的正文永久不可见。

## 修复策略

**让问答正文的可见性不依赖客户端 JS。** 把这三处入场动效从「JS 驱动、初态 opacity:0」改为 **CSS `@keyframes` 驱动、静止态即可见**：

- CSS 动画由浏览器 CSS 引擎播放，**不需要 JS/hydration**；旧 iOS 上 JS 即便全死，动画照样淡入并**落到 opacity:1**。
- 基础态（非动画）opacity 为默认的 1——即便 CSS 动画也不被支持，正文仍直接可见。**双重兜底、必然显示。**
- 现代浏览器观感不变（同样是 fade-up 入场）。

这直接、可靠地满足验收项「保证低版本 iOS 上内容可以正常显示」。

### 改动

| 文件 | 改动 |
| --- | --- |
| `src/app/globals.css` | 新增 `@keyframes enter-up / enter-up-lg / enter-down-lg` + `.enter-up/.enter-up-lg/.enter-down-lg` 工具类；`@media (prefers-reduced-motion: reduce)` 下置 `animation: none`（替代原 `useReducedMotion`，更稳且无需 JS） |
| `src/components/ai/answer-block.tsx` | `motion.div` → `div` + `enter-up` 类，去掉 `motion/react` 依赖 |
| `src/components/ai/question-header.tsx` | 同上（保留 `memo` 包装） |
| `src/components/ai/turn-pager.tsx` | 内层 `motion.div`（入场）→ `div` + 方向类（`enter-up-lg`/`enter-down-lg`，按 `direction` 选，`key={index}` 保留以重放）；外层 `motion.div style={{ y: offset }}`（越界翻页手势）**保留**——它 SSR 出 `transform:none`（可见），且是交互增强，非可见性门 |

### fix-it-twice（S2 强制）

先写**复现失败测试**再修：`renderToStaticMarkup` 服务端渲染 `AnswerBlock` / `QuestionHeader`（及 `TurnPager` 内容），断言首屏 markup **不把正文藏在 `opacity:0` 之后**。

- 现状：motion SSR 出 `opacity:0` → 测试**红**（已实证 SSR 确实产出 `opacity:0;transform:translateY(8px)`）。
- 修后：CSS 类、基础态可见 → 测试**绿**。

## 边界 / 已知局限（MR 中显式声明）

- 本修复解决的是**内容可见性**（issue 报的症状）。旧 iOS 上 hydration 仍会因 lookbehind 报错而夭折 → **页面交互（按钮/续问）在这些机型仍不可用**。但分享页对未登录访客本就是**只读查看**、交互需登录跳转，故不影响本 issue 的核心诉求。
- 彻底修 hydration（懒加载 shiki/mermaid/marked 把 lookbehind 移出首屏包）是**更大、更高风险**的独立改造，建议另开 issue，不并入本次。
- 视觉观感（入场动效手感、方向弹簧近似为 CSS 缓动）属**视觉类**，MR 标「⚠️ 需人工核验」。

## 验收假设（自拟）

- 「内容渲染区域新特性的兼容」= 指内容区依赖的新特性（motion 的 JS 驱动 opacity 入场）在旧 iOS 上不兼容导致内容不可见；本次通过去除对 JS 的可见性依赖来兼容。
- 目标机型下限按 iOS < 16.4（lookbehind 分水岭）理解。

## 变更记录

| 日期 | 阶段 | 一句话 |
| --- | --- | --- |
| 2026-07-13 | 诊断+实现 | 实证 SSR 正文被 motion opacity:0 门隐藏、旧 iOS hydration 因 lookbehind 夭折；改 CSS 入场动效使正文不依赖 JS 即可见 |
