# 回答区流式 Markdown 渲染 — 设计稿

> 本文是设计/规格（spec）。
> 关联：AI 交互主页面 [`ai交互主页面.md`](./ai交互主页面.md)、DeepSeek 接入 [`接入deepseek大模型与agent.md`](./接入deepseek大模型与agent.md)。

## 一、目标

把 AI **回答区**从纯文本逐字渲染升级为流式 Markdown 渲染，并专门解决流式输出的三类痛点：

1. **不完整语法导致的渲染异常**：逐字输出时语法结构常不完整——加粗/斜体缺闭合、代码块缺收尾 ```` ``` ````（先露源码再高亮）、表格分隔行不全、公式符号不匹配报错、标题先显示 `##`、链接先显示 `[x](y`、图片/媒体先露源码、无序列表 `-` 误命中标题、脚注未完角标错位。
2. **渲染性能**：频繁 DOM 更新卡顿、重绘重排、渲染间隔过长导致"视频变幻灯片"。
3. **体验**：不完整语法暴露给用户、缺打字机视觉反馈。

范围限定：仅**回答区**（`AnswerBlock`）。思考面板（`ThinkingPanel`）保持现有纯文本逐字渐显，`StreamingText` 组件保留。

## 二、方案：专用组件 + streamdown 引擎 + 自建打字机平滑层

不完整语法补全、分块性能、安全这些最难且易错的部分，交给久经验证的引擎 **streamdown**（Vercel 出品，专为 AI 流式设计）兜底；我们在外面封装自己的 `StreamingMarkdown` 组件，并自建 `useTypewriter` 平滑层解决节奏/打字机体验。

### 依赖（公共源 `--registry=https://registry.npmjs.org/` 安装）

| 包 | 用途 |
|---|---|
| `streamdown@2` | 渲染引擎：内置 `remend`（不完整 Markdown 补全）、分块 memoization、`remark-gfm`、`rehype-harden`+`rehype-sanitize`（XSS 安全） |
| `@streamdown/code` | 代码块语法高亮插件 |
| `@streamdown/math` + `katex` | 数学公式（行内 `$...$`、块级 `$$...$$`），需 `import "katex/dist/katex.min.css"` |

**不引入** `@streamdown/mermaid`（本期不要 mermaid）。React 19 满足 streamdown 的 peer（^18 || ^19）。

## 三、文件结构

| 文件 | 职责 | 动作 |
|---|---|---|
| `src/components/ai/use-typewriter.ts` | 纯逻辑 hook `useTypewriter(text, active)`：以 rAF 稳定节奏返回"已揭示前缀"，追赶 `text`；`active=false` 立即补全为全文；`prefers-reduced-motion` 时直接全量。打字机平滑层，与渲染解耦、可单测 | 新建 |
| `src/components/ai/streaming-markdown.tsx` | 客户端组件：`useTypewriter` + `<Streamdown plugins={{ code, math }} isAnimating={streaming}>`，渲染已揭示前缀；顶部 `import "katex/dist/katex.min.css"` | 新建 |
| `src/components/ai/answer-block.tsx` | 用 `<StreamingMarkdown text={text} streaming={streaming}/>` 取代 `<StreamingText>`；保留外层 `motion.div` 淡入 + `aria-live` | 改 |
| `src/components/ai/streaming-text.tsx` | 思考面板继续使用 | 不动 |
| `src/app/globals.css` | 加 Tailwind v4 `@source` 指向 streamdown 产物，使其类名被扫描 | 改 |

## 四、痛点 → 对策映射

| 痛点 | 对策 |
|---|---|
| 加粗/斜体/标题/链接/图片/列表/表格/脚注 未闭合先露源码或误渲染 | streamdown 的 `remend` 在解析前补全/隐藏未闭合 token，前缀本身的"不完整 markdown"由引擎兜底 |
| 公式符号不匹配报错 | `@streamdown/math` + KaTeX，未闭合时引擎容错不抛 |
| 代码块先显示 ```` ```lang ```` 源码再高亮 | 同上，未闭合围栏被引擎按代码块处理而非裸源码 |
| 频繁 DOM 更新卡顿、重绘重排 | streamdown 分块 memoization（仅重渲染变化的尾块）+ `useTypewriter` 用 rAF 把网络突发节流成稳定帧 |
| "视频变幻灯片" | `useTypewriter` 以稳定节奏揭示，解耦网络抖动 |
| 缺打字机反馈 | `useTypewriter` 提供逐步揭示的打字机视觉 |
| 不完整语法暴露 / XSS | 引擎补全不完整语法；`rehype-harden`/`sanitize` 内置，`<script>`/`onerror` 不执行 |

## 五、数据流

`useAgent`（不变，逐 token 累积 `answer`）→ `AnswerBlock` 传完整 `answer` 给 `StreamingMarkdown` → `useTypewriter` 控制揭示节奏返回前缀 → `Streamdown` 渲染该前缀（前缀是"不完整 markdown"，由引擎兜底）。流结束（`streaming=false`）时 `useTypewriter` 立即补全为全文，保证最终内容完整。

## 六、测试（Vitest + RTL）

| 测试 | 覆盖 |
|---|---|
| `use-typewriter.test.ts` | mock rAF/timers：揭示前缀随帧推进、追上 `text`、`active=false` 立即补全、reduced-motion 直接全量、`text` 变更后继续追赶 |
| `streaming-markdown.test.tsx` | `**粗体**`→`<strong>`、围栏代码→代码元素、`$a+b$`→KaTeX 节点、原始 `<script>` 被 sanitize 不执行 |
| `answer-block.test.tsx` | 更新：保留 textContent 断言；移除旧"光标"用例，改为"渲染 Markdown 元素（粗体）" |

## 七、风险与取舍

| 风险 | 应对 |
|---|---|
| streamdown 依赖较重（marked/mermaid/unified 等），bundle 变大 | 已确认接受引擎方案；mermaid 插件不启用，按需 tree-shake |
| jsdom 下 KaTeX/streamdown 渲染 | 仅做基础断言（元素存在/文本），不追像素级 |
| rAF 平滑参数（每帧揭示字数/节奏） | 首版给经验默认，集中在 `useTypewriter`，后续可调 |
| Tailwind v4 需扫描 streamdown 类名 | globals.css 加 `@source`，实施时验证样式生效 |
| 放弃回答区原逐字 blur 动画 | 由打字机平滑层提供等价或更好的视觉反馈 |

## 八、变更记录

| 日期 | 阶段 | 总结 |
|---|---|---|
| 2026-05-27 | 设计 | 确认专用组件 + streamdown 引擎 + 自建 useTypewriter 平滑层；范围 GFM+代码高亮+KaTeX（不含 mermaid）；仅改回答区 |
| 2026-05-27 | 实现 | 完成 5 任务（53 测试全绿）。真机联调（Playwright）验证标题/列表/代码高亮/加粗/公式均流式渲染、无源码暴露。联调发现并修复：①行内 `$...$` 需 `createMathPlugin({ singleDollarTextMath:true })` 才渲染；②useTypewriter 重构以通过 react-hooks lint |
