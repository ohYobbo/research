# datahub-research-fe 沉淀规范（loop 反馈收敛而来）

> 由 MR 评审反馈沉淀的**团队级代码规范**。`/issue-loop` 与 `/issue-loop-review` 每轮读取并遵循。
> 收录规则：只放"对本项目所有未来 issue 都成立"的规范；一次性修改不收，个人协作偏好进 memory 不收，跨项目规范上移公共层（沉淀四档路由见 `app/loop/sop-issue-loop-review.md §3`）。
> 每条**先经用户确认**才登记。

## 如何使用

- 写代码前扫一遍本表，命中的规范照做。
- 「机器化」列填对应 eslint 规则名 = 该规范已进 verify 门禁、会被 lint 自动挡；填 `—` = 仅人读、靠自觉+评审。
- 新增一条：追加到表末，`#` 递增；能写成 lint 的同步加 eslint 规则并回填规则名。

## 规范表

| # | 规范 | 来源 | 登记日期 | 机器化 |
| --- | --- | --- | --- | --- |
| 1 | 组件内不内联 `navigator.userAgent`/`navigator.platform` 解析；平台/浏览器判定统一走 `src/lib/env/platform.ts` | MR !1 | 2026-07-09 | ✅ eslint `no-restricted-syntax`（禁直读 `navigator.userAgent/platform`，豁免 `src/lib/env/**`） |
| 2 | chat completion 统一走 `src/lib/ai/deepseek.ts` 的 `completeDeepSeek` / `streamDeepSeek`，不要自己 `new OpenAI` 调 `completions.create`；非流式短补全**必须显式关 thinking**（否则 `content` 恒空且静默失败） | issue #9 / MR !8 | 2026-07-17 | ✅ eslint `no-restricted-syntax`（禁直调 `*.completions.create`，豁免 `src/lib/ai/**`；嵌入 `*.embeddings.create` 不在此列） |
| 3 | **成块内容的首屏加载一律用骨架屏，不用 Spinner**：抽屉、面板、页面、列表等「有版式可复刻」的区域，加载态复刻其最终版式做 pulse 占位；Spinner 只留给按钮动作态与无版式可言的小区域 | 用户指示 | 2026-07-29 | — |

## 明细

<!-- 需要展开说明"为什么/反例"的规范放这里，标题带上表格里的 # 号。已机器化的也保留人读说明。 -->

### #1 平台/浏览器判定统一走 `src/lib/env/platform.ts`

- **为什么**：UA 解析散在各组件难维护、难测、易漏边界（如 iPadOS 桌面级 UA）。集中到一处，SSR 安全、可单测。
- **怎么做**：需要判断平台/浏览器时 `import { isWebkitSafari, isFirefox, isMacOS } from '@/lib/env/platform'`；不要在组件里写 `navigator.userAgent`/`navigator.platform` 的正则。
- **反例**：`const isMac = /Macintosh/.test(navigator.userAgent)` 写在组件内。
- **强制**：eslint `no-restricted-syntax` 挡直读形态（违反=lint error=verify 门禁挡）；别名（`const n = navigator; n.userAgent`）与计算属性（`navigator['userAgent']`）抓不到，靠评审兜。
- 来源：MR !1（GlassSurface macOS 玻璃回退）评审反馈。

### #2 chat completion 统一走 `@/lib/ai` 封装（非流式必须关 thinking）

- **为什么**：`deepseek-v4-pro` **默认开 thinking**，而 reasoning token 与 content **共用同一个 `max_tokens` 预算**。
  非流式短补全若不显式关掉，思考会把预算吃光，轮不到写正文 → `content` 恒为 `""`、`finish_reason="length"`。实测：

  | 配置 | reasoning_tokens | content | 耗时 |
  | --- | --- | --- | --- |
  | `max_tokens: 64`，thinking 默认开 | 64（吃光） | `""` | — |
  | `max_tokens: 512`，thinking 默认开 | 512（照样吃光） | `""` | ~10s |
  | `max_tokens: 64` + `thinking: {type:"disabled"}` | — | 正常 | **~1.4s**（总 71 token） |

  **最危险的是它以 200 成功的形式静默失败**——不报错、不抛异常，只给个空串。调用方一兜底就静默降级：
  功能全哑，而单测全绿（单测通常 mock LLM，根本发现不了）。issue #9 的标题生成即中此招，靠真打 API 才暴露。
  靠调大 `max_tokens` 解决不了（512 都不够它想完），而且 reasoning 按输出计费——纯属白烧 token + 拖慢。
- **怎么做**：需要 chat completion 时 `import { completeDeepSeek, streamDeepSeek } from "@/lib/ai/deepseek"`。
  新增短补全场景就扩 `completeDeepSeek`，让「关 thinking + 超时 + 不重试」这套护栏**只有一处实现**。
- **反例**：`const c = new OpenAI({apiKey}); await c.chat.completions.create({ model, messages, max_tokens: 64 })`
  —— 没关 thinking，`content` 恒空，且看起来一切正常。
- **注意**：`reasoning_effort: "none"` **不可用**（API 只接受 high/low/medium/max/xhigh，传 none 直接 400）。
  正确写法是 `thinking: { type: "disabled" }`。
- **强制**：eslint `no-restricted-syntax` 挡 `*.completions.create(...)` 直调形态（违反=lint error=verify 门禁挡），
  `src/lib/ai/**` 豁免（唯一实现处）。**嵌入不在此列**——`*.embeddings.create`（见 `src/lib/rag/embed.ts`）
  无 thinking 参数，规则选择器只打 `completions`，不误伤。别名/`bind` 形态（`const create = c.chat.completions.create.bind(...)`）
  抓不到，靠评审兜（与 #1 同）。
- **护栏的另一半是测试**：lint 只保证调用方走封装；封装自身的正确性由 `src/lib/ai/deepseek-complete.test.ts` 焊死
  （断言 `thinking:{type:"disabled"}`、`maxRetries===0`、timeout 有限且 ≤15s）。两层缺一不可。
- **与跨项目层的关系**：`completeDeepSeek` 里的 `timeout: 8s` + `maxRetries: 0` 是**跨项目规范**
  「同步链路上的外部调用必须显式限时 + 可降级」（见 `app/CLAUDE.md` 跨项目代码规范 #1）在本项目的落地。
  本条 (#2) 的 lint 把调用方收口到 `@/lib/ai`，顺带让那条超时护栏也只有一处实现、绕不过去。
- 来源：issue #9（导出 PDF 混合定题）实现期真打 API 发现；对抗评审第 2 轮补出同一入口的超时缺失。

### #3 成块内容的加载态用骨架屏，不用 Spinner

- **判据（一句话）**：这块区域**有没有可复刻的最终版式**？有 → 骨架屏；没有（按钮里、一行文字旁）→ Spinner。
  抽屉 / 面板 / 页面 / 列表全部归前者。
- **为什么**：转圈只表达「在转」，不表达**将要出现什么**——位置、条数、行高一概不说，
  数据到达时整屏重排，用户的视线要重新找一遍落点。骨架屏把最终版式先占住，
  内容落位是「填进去」而不是「炸出来」，感知上也更快（同样的等待，看得见结构就不算空等）。
- **怎么做**：用**唯一**的通用组件 `src/components/ui/skeleton.tsx`，调用方只回答一个问题——
  **这块地方大概几行**：

  ```tsx
  {data === null ? <Skeleton rows={8} data-testid="hot-list-skeleton" /> : <List />}
  ```

  - `rows` 是唯一的造型参数；容器间距用 `className` 按所在版式给（`px-3 py-2` 之类）。
  - `data-testid` 传所在位置的名字，测试才有稳定抓手；`aria-hidden` 组件内部已加。
  - **不要再新建 `<X>Skeleton` 组件**。2026-07-30 前本项目为热榜 / AI 热点 / 文档库 / 会话列表
    各写过一份，每份都复刻自己那块的 padding 与参差宽度序列——用户看到的都是「一列灰条在扫光」，
    收益极薄，代价是四份的行高、间距、动效各飘各的。若某处确实需要特殊定位（如内容区骨架要
    对齐 `max-w-3xl` 容器），写一个**只做布局**的薄包装，条子仍交给 `Skeleton`
    （见 `conversation-skeleton.tsx`）。
- **动效是扫光不是脉冲**：`.skeleton-bar`（`globals.css`）走 antd 的 1.4s 渐变扫光，
  `prefers-reduced-motion` 下停在纯底色。不用 `animate-pulse`——整条一起明暗呼吸，
  一列多行时像整块在闪；扫光是一道高光从左往右过，方向感本身就在说「正在填」。
- **参考实现**：`src/components/ui/skeleton.tsx`（唯一实现）、
  `src/components/ai/conversation-skeleton.tsx`（只做布局的薄包装范例）。
- **反例**：`{data === null ? <div className="mt-8 flex justify-center"><Spinner label="加载中" /></div> : <List/>}`
  —— 热榜抽屉原先即如此，一屏卡片在转圈消失的瞬间凭空出现。
- **Spinner 仍然正确的场景**：按钮内的动作态（提交中 / 上传中）、附件 chip 上的小状态、
  「加载更多」按钮——这些没有版式可复刻，画骨架反而是噪音。
- **不机器化的原因**：判据是「有没有版式」，lint 看不出来；靠本条 + 评审。
- 来源：用户指示（热榜抽屉加载态），并要求推广到今后所有类似抽屉 / 页面。
  2026-07-30 用户再次指示「骨架屏不需要每个地方单独定制，模仿 antd 只控制 rows」，
  据此把四份定制实现收敛为一个通用组件（本条「怎么做」整段随之重写）。
