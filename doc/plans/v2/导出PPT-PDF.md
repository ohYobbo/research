# 深入研究回答 → 精美 PDF 导出（PPT 二期）

> 分支：`feature/v2/导出PPT-PDF`（从 `feature/v2/main` 检出）
> 状态：**计划待确认** —— 确认后才编码。

## 1. 背景与目标

产品定位是"深入分析助手"（`SHARE_META_TITLE = "深入分析 - AiHead"`）。研究类回答是一段 15000–30000 字的 Markdown 长文（`skills/research/SKILL.md` 横纵分析法），用户需要把这份回答变成**可分发的精美成品**。

本期目标（一期）：**把"当前这一轮"的研究回答导出成一份精美 PDF，点击即在浏览器下载**。PPT 作为二期（见 §9），本期的中间表示（IR）为其预留通路。

## 2. 已确认的设计决策（brainstorming 收敛）

| 决策点 | 结论 |
| --- | --- |
| 一期范围 | **只做 PDF**；PPT 二期单独排 |
| 生成位置 | **后端**（Node API 路由），不放客户端 |
| PDF 引擎 | **`@react-pdf/renderer`**（纯 Node，无 headless Chromium）；数学公式非重点，KaTeX 走尽力而为 |
| 导出单元 | **当前这一轮**：问题 + 回答 + 来源（复用 `SharedTurnDraft`） |
| 交付方式 | **直接下载**，不落库（无 Storage / 签名 URL / 清理逻辑） |
| 入口 | 顶栏"分享"按钮旁加"导出"按钮，同 `meta` 门控 |
| 版本主分支 | 沿用 `feature/v2/main` |

**为什么后端 + react-pdf**：中文字体必须服务端嵌一次（跨机器可控）；同一回答任何浏览器导出结果一致；纯 JS 无浏览器 → 规避本项目 standalone 上 sharp 会 502、`next/image` 被迫关优化的运维雷；一个干净的下载端点，未来加"落库/分享"几乎顺带。

## 3. 架构总览

```
当前轮 SharedTurnDraft{question, answer(MD), sources[]}
        │  POST /api/export/pdf
        ▼
  ┌─────────────────────────────────────────┐
  │ 后端 (Node runtime)                       │
  │  ① markdown → 统一 IR（章节树+引用锚点）    │  src/lib/export/markdown-ir.ts
  │  ② 引用编织（[n] ↔ sources → 内联+尾注）    │  src/lib/export/citations.ts
  │  ③ IR → @react-pdf 组件树 → renderToBuffer │  src/lib/export/pdf/*
  │     （嵌入 Noto Sans SC，minimax 版式）      │
  └─────────────────────────────────────────┘
        │  application/pdf + Content-Disposition
        ▼
  浏览器 Blob 下载（<a download>）
```

**分层原则**：IR 与渲染器解耦。一期只有 `IR → PDF` 一条渲染路径；二期加 `IR → LLM 幻灯片大纲 → pptxgenjs` 第二条，IR 与引用编织完全复用。

## 4. 模块拆分与技术要点

### 4.1 Markdown → IR（`src/lib/export/markdown-ir.ts`）
- 用 **`unified` + `remark-parse` + `remark-gfm`** 解析成 mdast（与前端 streamdown 的 GFM 语义对齐：表格、删除线等），再降维成导出 IR。**不依赖 streamdown 的 transitive 依赖**，直接装 remark 系。
- IR 节点覆盖：`heading(1-6)` / `paragraph` / `list(ordered|bullet)` / `table` / `blockquote` / `code(block)` / `inlineCode` / `strong` / `emphasis` / `link` / `image` / `thematicBreak`。行内文本降维成 `run[]`（text|code|strong|em|link|citation）。
- 数学（`$...$`）：本期尽力而为——保留原文文本，不做公式排版。

### 4.2 引用编织（`src/lib/export/citations.ts`）
- 镜像前端 `citation.tsx` 语义：在文本 run 里识别 `[n]`，若 `n` 命中 `sources` 里已知 index → 标为 `citation` run（PDF 渲染成上标 `[n]`）；**跳过 code/inlineCode 子树**避免误伤 `arr[1]`；未知编号原样保留为普通文本。
- 正文末尾生成"来源"尾注区：按 index 排序列出被引用的 `SourceRef`——web 显示 `标题 · 域名/URL`（+ `publishedDate`），doc 显示 `标题 · section`。

### 4.3 PDF 模板（`src/lib/export/pdf/`）
- `theme.ts`：镜像 minimax 设计 token —— 正文 `ink` 近黑、`coral(#ff5530)` 作强调（标题装饰线 / 链接 / 引用标记）、`steel/muted` 作次要文字；A4 纸白底。
- `document.tsx`：`IR → @react-pdf` 组件树。
  - **封面**：产品字标（AiHead / 深入分析）+ 标题（= 问题，超长截断）+ 生成日期。
  - **目录**（可后置）：回答含 ≥2 个标题时由 H1/H2 生成。
  - **正文**：标题/段落/列表/引用块/代码块/行内样式/链接逐一映射。表格用 `View` flex 行列 + 边框手绘（react-pdf 无原生 table）。
  - **页眉页脚**：页脚右下角页码（`render` 拿 `pageNumber`）。
  - **来源**尾注区（§4.2）。
- `render.ts`：`Font.register` 注册字体 + `renderToBuffer(<Document/>)`，字体在模块级只注册一次。

### 4.4 中文字体（关键地基，已按"在意体积"定策略）
- DM Sans 只有 latin 子集，全项目无 CJK 字体。**导出统一用 Noto Sans SC**（覆盖中英，规避跨字体缺字）。
- **子集化策略（体积优先，已定案）**：不 vendor 完整字体（一档 ~8–10MB），改用可复现脚本 `scripts/subset-fonts.*`（`fonttools pyftsubset`）把 Noto Sans SC 裁到「GB2312/通用规范常用汉字（~6–7k 字）+ 全拉丁 + 中西标点数字」子集，只保留 **Regular(400) + Bold(700) 两档**，裁后合计约 **4–6MB** 入库（`src/lib/export/assets/fonts/`）。保留 Bold 因 react-pdf 不合成 faux bold，标题/`**强调**` 需真 Bold 字形。
- **权衡**：子集外的极生僻字（古字/个别人名）会缺字；商业/研究长文场景概率极低。脚本可复现，日后扩字集或换字体一键重生成，来源与许可（OFL）记在脚本头注。
- @react-pdf 经 fontkit 会把用到的字形再嵌进产物 PDF，输出体积仍小。
- standalone 部署需 `next.config.ts` 的 `outputFileTracingIncludes` 显式纳入字体路径（见 §7 风险）。

### 4.5 API 路由（`src/app/api/export/pdf/route.ts`）
- `export const runtime = "nodejs"`（react-pdf 需 Node，禁 edge）。
- 鉴权：Supabase server client 校验登录，未登录 401。
- 入参：`{ question, answer, sources?, title? }`（即 `SharedTurnDraft`）。**做长度上限校验**（answer 超过阈值直接拒绝，防滥用），参照现有 `route.ts` 的入参校验风格。
- 出参：`renderToBuffer` → `application/pdf` + `Content-Disposition: attachment; filename*=UTF-8''<encoded>.pdf`（中文文件名走 RFC 5987 编码）。
- 文件名：问题/标题 slug + 日期（服务端 `new Date()` 可用，此非 Workflow 脚本环境）。

### 4.6 前端入口（`src/components/layout/export-button.tsx`）
- 照抄 `ShareButton` 形状：图标按钮（`lucide-react` 的 `FileDown`/`Download`）+ 同 `meta` 门控，读 `meta.turn`。
- 一期只有 PDF：点击 → `fetch` POST → 拿 blob → `createObjectURL` → `<a download>` 触发 → `revokeObjectURL`。按钮带 loading 态，失败静默/内联提示（同 Share 的容错风格）。
- 挂载点：`main-shell.tsx:180`，紧邻 `<ShareButton>`。
- 二期 PPT 落地时，此按钮升级为下拉菜单（导出为 PDF / PPT），结构预留。

## 5. 依赖与资产新增

| 类型 | 项 | 说明 |
| --- | --- | --- |
| 新依赖 | `@react-pdf/renderer` | 后端渲染 PDF（先验证 React 19 兼容，见 §7） |
| 新依赖 | `unified` `remark-parse` `remark-gfm` | markdown → mdast（直接依赖，不吃 transitive） |
| 资产 | Noto Sans SC **子集**（Regular+Bold，~4–6MB） | 用 `scripts/subset-fonts.*`（pyftsubset）裁「常用汉字+拉丁+标点」；vendor 裁后产物入 `src/lib/export/assets/fonts/`（OFL，注明来源）。fonttools 为构建期工具，不入 package.json |

**无** schema/migration/RLS 改动（直接下载、不落库）。

## 6. 分步实施任务

> 开发期按此 checklist 推进；收尾时按"全局视角"回写 §4/§9。

- [x] **T0 依赖 spike**：装 `@react-pdf/renderer`，写最小 `renderToBuffer` 冒烟（含中文 + 一档 Noto Sans SC），确认在 Next 16 / React 19 / Node 22 下能出合法 PDF（`%PDF` 开头）。**这是首要不确定点，先打通再往下。** 验证：node 脚本或 vitest 断言 buffer 非空且以 `%PDF` 开头。
- [x] **T1 IR 解析**：`markdown-ir.ts` + 单测。验证：headings/lists/tables/blockquote/code/emphasis/links 解析成预期 IR。
- [x] **T2 引用编织**：`citations.ts` + 单测。验证：`[n]` 命中 source→citation run、code 内不误伤、未知编号原样、尾注按序去重。
- [x] **T3 PDF 模板**：`theme.ts` + `document.tsx` + `render.ts`，IR→组件树全覆盖 §4.3。验证：用一份真实研究回答（含标题/表格/引用）跑通，人工看版式。
- [x] **T4 字体嵌入**：用 `scripts/subset-fonts` 生成 Noto Sans SC 子集（Regular+Bold），vendor 入库，`Font.register` 中文正常显示；配 `outputFileTracingIncludes`。验证：中文回答导出无缺字/豆腐块，字体文件合计 ≤ ~6MB。
- [x] **T5 API 路由**：`/api/export/pdf`，鉴权 + 入参校验 + 下载响应头。验证：`curl`/浏览器打到端点拿到可打开的 PDF；未登录 401；超长入参被拒。
- [x] **T6 前端按钮**：`export-button.tsx` 接进顶栏，端到端下载。验证：会话页点导出 → 浏览器下载 → PDF 正常打开；`meta` 为 null（新会话/分享页）时按钮不显示。
- [x] **T7 端到端验证**：`/verify` 跑真实链路；`npm test` 全绿；`npm run lint`。

## 7. 风险与已知限制（收尾更新）

**已消除：**
1. ~~`@react-pdf/renderer` × React 19 / Next 16 兼容~~ —— T0 已验证 v4.5.1 在 React 19.2 / Node 22 出合法 PDF；pdfmake 退路未用。
2. ~~CJK 字体体积~~ —— 子集化后 Regular+Bold 合计 **4.6MB**；standalone 打包已在 `next.config.ts` 配 `outputFileTracingIncludes` 纳入字体。

**接受的已知限制（本期不解，二期或后续再议）：**
1. **中文换行处偶发连字符**：react-pdf/textkit 对 CJK 支持有限——只有真空格 U+0020 才是"无连字符断点"，中文无空格。渲染层在 CJK 字符间插 U+200B（`blocks.tsx cjkBreakable`，fontkit 视其为零宽默认可忽略字符）改善断行，但长中文串换行处仍可能出现连字符。尝试过给子集字体新增零宽 glue 字形（U+FEFF），因该可变字体实例化后 fontTools 加字形破坏内部 glyph map 而未成，留待后续（换带零宽字形的字体，或改渲染引擎）。
2. **斜体呈直立**：Noto Sans SC 无真斜体，`*强调*` 渲染为直立（不崩溃，见 §4.4）。
3. **代码块中文可能缺字**：代码用内置 Courier（拉丁等宽），代码块内的中文会缺字；研究报告代码块罕见且多为拉丁，暂接受。
4. **数学公式**：按原文文本渲染，不排版（已确认非重点）。
5. **子集外字符被清洗（不再是缺字/重叠）**：emoji、变体选择符/键帽组合、GB2312 外生僻字、部分符号等字体缺字字符，由 `sanitizeForFont`（§8.2）统一剔除或替换成 ASCII，避免 `.notdef` 与汉字重叠或让 pdfkit 崩溃——语义符号（箭头等）换 ASCII、装饰性字符（emoji）直接丢弃。要真正渲染这些字形须扩子集（`scripts/subset-fonts`）或引入相应字体。

**仍需关注：**
1. **宽表溢出**：react-pdf 无原生 table，已用等宽 flex 列 + 单元格换行；超宽表在 A4 上仍可能拥挤，暂未做字号自适应。
2. **长文渲染耗时**：15000–30000 字 PDF 渲染需数秒；前端有 loading 态，必要时给路由设 `maxDuration`。

## 8. 里程碑（阶段级）

| 日期 | 阶段 | 一句话总结 |
| --- | --- | --- |
| 2026-07-07 | 设计确认 | brainstorming 收敛，方案成文，经用户确认 |
| 2026-07-07 | 地基打通 | T0–T4：react-pdf 兼容 ✅、IR + 引用编织 + PDF 模板 + Noto Sans SC 子集（Regular/Bold 各 2.25MB，GB2312）打通，出含中文/引用的 PDF |
| 2026-07-07 | 端到端 | T5–T6：`/api/export/pdf` 路由（Node runtime，鉴权 401 已验）+ 顶栏导出按钮接通，会话页一键下载 |
| 2026-07-07 | 验证收尾 | T7：export 31 测试全绿、全量 510 测试全绿、tsc 0 错、lint 干净；pdf.js 光栅化人工核对版式；样张对齐 minimax 版式 |
| 2026-07-08 | 对抗性审查修复 | 多代理 code-review（4 finder→12 候选→7 CONFIRMED）后修 3 处：①文件名切断代理对致 500 ②纯图片段多图只留首图 ③纯图片链接被整条丢弃；export 测试增至 35，全量 515 全绿 |
| 2026-07-08 | 长文崩溃 + emoji 修复 | 从两个线上会话第一性原理定位：①页码脚 fixed+absolute+bottom+render 在 6+ 页文档必崩（`unsupported number` 500，长文全灭）②emoji/键帽序列缺字与标题重叠。给页脚显式 height 修①，新增按字体真实 cmap 清洗文本的 `sanitizeForFont` 修②；export 测试增至 46，全量 529 全绿 |

### 8.1 对抗性审查修复（2026-07-08）

高强度 workflow code-review 复审整个导出子系统，7 条 CONFIRMED、3 条驳回。本轮修掉 3 处正确性缺陷（其余为清理项/取舍，暂缓）：

- **文件名截断切断代理对 → 接口 500**（`filename.ts`）：`exportBaseName` 用 `slice(0,40)` 按 UTF-16 码元截断，问题标题第 40 码元若是 emoji/生僻字高半区会留下孤立高代理，`contentDisposition` 的 `encodeURIComponent` 抛 `URIError`；且该调用在 `route.ts` 的 try/catch 之外——PDF 已渲染成功仍返回 500。改为 `Array.from().slice()` 按码点截断，并在 `contentDisposition` 加剔除未配对代理码元的防御性二道闸。
- **纯图片段多图只留首图**（`markdown-ir.ts`）：`onlyImage` 用 `find` 只取首图但 `rest` 守卫允许多图，`![a](x)![b](y)` 会静默丢掉后续图。改为 `filter` 收全部图、逐张出 image 块。
- **纯图片链接被整条丢弃**（`markdown-ir.ts`）：`[![alt](img)](url)` 的 label 为空 → `if(value)` 假 → 链接与 href 全丢。改为 label 空时回退用 href 作可见文字。

**未纳入本轮**：U+200B 污染中文可复制/搜索文本（§7 已知限制 1 的副作用，属换行取舍，待定方向）；`shortUrl`/引用拆分/`collectCitedIndices` 三处 DRY/死代码清理。

### 8.2 长文导出崩溃 + emoji 重叠修复（2026-07-08）

以两个线上会话为样本，第一性原理复现并定位（用真实会话内容驱动 `renderResearchPdf` 直接抓异常与逐段二分）。两个 bug 各有独立根因，互不相关：

- **根因 A：多页长文导出必崩（`unsupported number: -9.9e21` → 接口 500）**。二分锁定到页码脚：`document.tsx` 的页脚是 `<Text fixed absolute bottom render={页码}>`。这三者叠加、且文档 ≥ ~6 页时，react-pdf 逐页重排该固定元素、按 `bottom` 反解 `top` 需要自测高度，测量在后续页产出非有限值，pdfkit 收到垃圾坐标直接抛错。隔离实验：200 段带页脚 OK、300 段崩；同文档去掉页脚 500 段也不崩；`bottom` 换 `top` 或补显式 `height` 均可解。**研究长文动辄十余页，此前 100% 崩**，正对应用户「有时候导出会失败」（短答能出、长答全灭）。
  - **修复**（`pdf/theme.ts`）：给 `styles.footer` 补 `height: 16`（+`lineHeight: 1.2`），保留 `bottom: 26` 视觉不变。显式高度免除 react-pdf 的逐页测量，坐标恒定有限。此前误判的「箭头/制表符/emoji」全是烟雾——剔除它们对崩溃无影响，纯页数×固定页脚所致。

- **根因 B：emoji 与标题重叠、且 emoji 未渲染**。字体是 Noto Sans SC 的 GB2312 子集（7853 码点，无任何 emoji 字形）。会话里标题用键帽 emoji `1️⃣ 2️⃣`（基数字 + `U+FE0F` 变体选择符 + `U+20E3` 组合键帽）；后两个组合码点在 cmap 无字形，渲染成 `.notdef` 且推进宽异常 → 与其后标题汉字重叠。
  - **修复**（`pdf/fonts.ts` 新增 `sanitizeForFont`，`blocks.tsx` / `document.tsx` 接入）：以**字体文件真实 cmap 为唯一真源**（`fontkit.openSync(...).characterSet`，Regular/Bold 并集，二者实测完全一致），对所有触达 react-pdf 的文本逐码点清洗——命中 cmap 保留；否则查一张小替换表把**有语义**的符号换 ASCII（`↔`→`<->`、`◄`→`<`、`⇒`→`=>` 等，避免把「A↔B」删成「AB」）；再否则丢弃（emoji / 生僻字 / 变体选择符 / ZWJ / 键帽组合）。丢弃遗留的行首/重复空格折叠，使「📊 数据」清成「数据」、「1️⃣ 如何」清成「1 如何」，而跨 run 边界的既有空格不受影响。子集内已有的符号（如 `→ U+2192`）原样保留，不误替换。

**清洗范围与取舍**：正文/链接/图片 alt（`blocks.tsx`）、标题与来源行（`document.tsx`）均清洗；围栏代码块也清洗，但传 `collapseWhitespace=false`（空格是对齐语义，不折叠，见 §8.3）；`<Document title>` 元数据保留原文（不参与 textkit 排版，无重叠/崩溃风险，利于 PDF 属性检索）。行内代码仍用 Courier（拉丁标识符为主）。

**健壮性**：`supportedCodepoints()` 读字体失败时 try/catch 降级为「不清洗」（至多回到修复前 emoji 表现，绝不让清洗层自己变成新的 500 源；页脚崩溃已由根因 A 独立修好）。`fontkit` 提升为直接依赖，缺声明补 `src/types/fontkit.d.ts` 最小面。

**验证**：两个线上会话经修复后管线均正常出 PDF（长文 >6 页、键帽标题无组合码点残留、基数字保留）；新增 `fonts.test.ts`（清洗单测 9 例）与 `render.test.ts` 两条回归（多页长文不崩、emoji/键帽/箭头清洗后仍可读）；export 46 例、全量 529 例全绿，tsc 0 错、lint 干净。

### 8.3 代码块树形图/框图乱码修复（2026-07-08）

用户反馈同一会话「二、竞争格局图谱」等 ASCII 框图/树形图在 PDF 里乱码。用 PyMuPDF 光栅化实图定位：围栏代码块用的是 `MONO_FAMILY`（Courier，拉丁 AFM 内置字体），**既无中文字形也无框线字形**——中文经 WinAnsi 编码被映射成随机拉丁乱码（`（Agent ↔ 用户界面）`→`Agent "(7Lb`）、框线 `─│┌┐` 直接消失。

- **根因**：字体选错，不是缺字。框线字符 `─│┌┐└┘├┬┴┼` 与中文其实都在 Noto Sans SC 子集里；只是代码块没用它。
- **修复**（`theme.ts` + `blocks.tsx`）：代码块 `codeText` 字体从 Courier 改为 `FONT_FAMILY`（Noto Sans SC），中文与框线即正常渲染；代码块文本也过 `sanitizeForFont(value, false)`——`collapseWhitespace=false` 保住对齐空格（框图缩进是语义），只把字体缺字的符号逐码点替换（`↔`→`<->`）或丢弃，避免杂散字形。
- **取舍（已与用户确认）**：Noto Sans SC 是比例字体、非等宽，纯左对齐的树形图（`├── └── │`）对齐良好；带方框的框图（`┌──┐│└──┘`）方框会略有错位但完全可读，远胜此前的整块乱码。要严丝合缝需另嵌等宽 CJK 字体（+2–4MB），本轮不做。行内代码保持 Courier（拉丁标识符为主、等宽更像代码）。
- **验证**：三处框图（协议生态框图、协议选型树形图、竞争格局架构图）光栅化人工核对，中文/框线/`<->` 均正确；新增 `render.test.ts` 代码块回归 + `fonts.test.ts` `collapseWhitespace=false` 单测；export 50 例、全量 533 例全绿。注：react-pdf 多次渲染下个别 CJK 字的 ToUnicode 抽取会串味（视觉正常、文本层偶发乱码），回归断言改用「框线整段 + `<->`」而非 CJK 串以避免闪测。

| 日期 | 阶段 | 一句话总结 |
| --- | --- | --- |
| 2026-07-08 | 代码块框图修复 | 代码块字体 Courier→Noto Sans SC（含中文与框线字形）+ 代码块纳入清洗（不折叠空白）；树形/框图不再乱码；export 50 例、全量 533 全绿 |

### 8.4 代码块升级为等宽 CJK 字体（2026-07-08，字体选型已被 §8.5 修正）

> ⚠️ 本轮选的 Noto Sans Mono CJK SC **框线字符是全宽**，导致框图仍错位——已被 **§8.5** 换成 Sarasa Mono SC 取代；此处保留为历史。下方 `NotoSansMonoCJKsc.subset.otf` 已删除。

§8.3 用正文比例字体救活了框图（不再乱码），但方框仍略有错位。本轮按 §8.3 留的方向落地「方案 2」：为代码块单独嵌一款**等宽 CJK 字体**，让 ASCII 框图达到终端级对齐（先用 PyMuPDF 光栅化做了 A/B 实图对比，经用户确认再落地）。

- **字体**（`assets/fonts/NotoSansMonoCJKsc.subset.otf` + `scripts/subset-mono-font.py`）：Noto Sans Mono CJK SC（与正文 Noto 同族，等宽 + CJK 全宽 + 框线字形），源字体 16MB，子集化到 **2.95MB**（GB2312 + 拉丁 + 框线/方块/几何/箭头/标点）。是 CFF/OTF —— react-pdf 已实测可嵌入并渲染 CFF（本方案唯一技术不确定点，已排除）。
- **接线**（`fonts.ts` + `theme.ts` + `blocks.tsx`）：`registerFonts` 增注册 `MONO_CJK_FAMILY`；`codeText` 字体指向它；代码块清洗改按**该字体自身的 cmap**（`sanitizeForFont(v, {mono:true, collapseWhitespace:false})`）——故 `↔` 原生保留（此前比例字体缺字被清成 `<->`），只有连它也缺的 `◄►` 才替换为 `<>`。`sanitizeForFont` 重构为双 cmap（正文 Noto Sans SC / 代码 Mono CJK），选错 cmap 会误删/误留字形。
- **范围**：仅代码块换等宽 CJK；正文/标题仍 Noto Sans SC（比例），行内代码仍 Courier（拉丁标识符为主）。`next.config` 字体追踪本就是 `assets/fonts/**`，已覆盖新 `.otf`，无需改。
- **取舍**：+2.95MB 字体资产换框图终端级对齐（经用户确认值得）。可再收窄子集。
- **验证**：真实会话经生产管线出 PDF，三处框图光栅化人工核对——框线成列、方框对齐、`↔` 原生渲染；新增 `fonts.test.ts` 双 cmap 单测、`render.test.ts` 框线回归改断「两段框线」；export 51 例、全量 534 例全绿，tsc 0 错、lint 干净。

### 8.5 框图仍错位：定位到「字体框线全宽 + react-pdf 折叠行首缩进」两根因并彻底修复（2026-07-08）

§8.4 换了等宽 CJK 字体后，用户反馈框图（`协议生态`、`竞争格局图谱`）**仍明显错位**。开对抗性审查，从第一性原理逐字测量字宽 + 抽取 PDF 文本层坐标，定位到**两个各自独立的根因**，一并根治：

- **根因一 · 字体框线全宽**：LLM 画 ASCII 框图用「终端单元格」模型——ASCII / 框线 `─│┌└` 各占 **1 格**、CJK 占 **2 格**。而 Noto Sans Mono CJK 把框线做成**全宽（1000，与 CJK 同宽）**：横线 `──` 比其下 ASCII 文字宽一倍，方框合不拢。**改用 Sarasa Mono SC**（更纱黑体·等距，Iosevka 半宽拉丁 + Source Han 全宽 CJK）——实测框线 = ASCII = 空格 = **500 半宽**、CJK / 全角标点 = **1000 全宽**，正是终端网格。子集 `assets/fonts/SarasaMonoSC.subset.ttf`（**2.03MB**，TrueType/glyf；比旧 Noto 子集还小）。**子集时须丢 GSUB/GPOS/GDEF/gasp/竖排表**：Sarasa 这些表较富，fontkit 嵌字时会抛 `Not a fixed size` 致导出崩溃；只留 cmap/glyf/hmtx 等水平排版必需表。
- **根因二 · react-pdf 折叠行首缩进**：抽 PDF 文本层坐标发现，react-pdf/textkit 把每行**行首空白**渲染成负偏移——首个字符一律吸附到内容左边界，行首空格被拽到页边距左侧。后果：以空格起头的行（树形图 `    ├──` 子节点、多层框图跨层连接线）丢失缩进、跨层错位；以 `│`/`├` 起头的行却正常。**`preserveCodeIndent`（`fonts.ts`）把每行行首空格/制表符换成 U+00A0**（NO-BREAK SPACE，Sarasa 里同为 500 宽，但 textkit 不折叠它），缩进得以按实宽保留。仅换行首、仅代码块。
- **箭头对齐微调**：实心三角 `◄ ► ◀ ▶` 在框图里当水平连接箭头（`A ◄───► B`），LLM 按 1 格算，但 Sarasa 把「几何形状」渲染成全宽 2 格、右推方框。故 `MONO_FORCE_ASCII`：mono 下强制把这 4 个换成半宽 `<`/`>`（即便字体有字形），连接线回到网格。方向箭头 `↔ → ←` 多在行尾散文、非结构，保留原生。
- **已知残余（非渲染层可修）**：个别 LLM 生成的框图**自身**列宽算错（如 `协议生态` 的 `（Agent ↔ 用户界面）` 注释行比框宽 3 格），以及 `● ■ ▲` 等几何符号仍全宽——这些是上游图本身的问题，渲染层已在其能控范围内严丝合缝。
- **验证**：真实会话 `agent开发` 经生产管线出 14 页 PDF，`协议生态` / `竞争格局` / 选型树三处光栅化人工核对——方框成列对齐、跨层连接对位、树形缩进正确；抽文本层坐标断言缩进行 x 明显右于无缩进行（防折叠回归）。新增 `preserveCodeIndent` 单测 + 行首缩进渲染回归；GB2312 7445 字零丢失。export 56 例、全量 539 例全绿，tsc 0 错、lint 干净。

| 日期 | 阶段 | 一句话总结 |
| --- | --- | --- |
| 2026-07-08 | 等宽 CJK 代码块（§8.4，已被 §8.5 修正） | 代码块嵌 Noto Sans Mono CJK 子集——但框线全宽，框图仍错位 |
| 2026-07-08 | 框图彻底对齐（§8.5） | 换 Sarasa Mono SC（框线半宽=终端网格，−0.9MB）+ preserveCodeIndent（U+00A0 兜行首缩进）+ 三角箭头强制半宽；三处框图/树对齐；export 56、全量 539 全绿 |

## 9. 二期展望：PPT

- 本质是**内容重构**（长文 → 每页标题 + 3–5 要点 + 演讲备注），不是把正文贴上幻灯片。需在 IR 之上加一次 **LLM 大纲重构**。
- DeepSeek 封装（`src/lib/ai/deepseek.ts`）**不支持 `response_format`/JSON schema**，且只流式、强开 thinking。要拿结构化幻灯片大纲，走 **function-calling**：定义 `emit_slides` 工具，让模型以 arguments 交 `slides[]`（title/points/notes）。可能需要给封装加一个非流式轻量变体。
- 渲染：`slides JSON → pptxgenjs`（Node，可嵌 CJK 字体，出真正可编辑 .pptx）。幻灯片形态（可编辑 .pptx / 演示级视觉）二期启动时再与用户确认。
- 前端：一期的导出按钮升级为下拉菜单（PDF / PPT）。
