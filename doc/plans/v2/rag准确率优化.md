# RAG 准确率优化（评测集 → anydoc 换引擎 → 结构化切块 → 父节回填 → rerank）

> 状态：计划已经用户确认（2026-08-17）。按 Phase 分批实施，每 Phase 一个功能分支挂 `feature/v2/main`，独立合并。

## 背景与总原则

用户提出「接入 anydoc 统一转化 + 模仿 Obsidian 的内容/结构/关系分层 + 优化 chunk」以提高 RAG 准确率。经评估修正为本计划：

- **归一化层已存在**（`src/lib/documents/extract/` 产出归一化 markdown + 质量闸门 + 派生 `.md`），不重复建设，只**换引擎不动契约**；
- **结构层是真增量**：当前 chunk 只记最内层 heading、heading 不进嵌入文本、跨节块只标首节；
- **跨文档关系层（GraphRAG）不做**：Obsidian 的关系靠人写 wiki-link，上传文档没有；个人文档库 + top-6 场景 ROI 不成立。文档内关系由父节回填覆盖；
- **补上被漏掉的更大杠杆**：rerank / 评测集（无尺子则「提高准确率」不可证伪）。

## Phase 划分

### Phase 0 — 评测集（本分支 `feature/v2/rag评测集`）

先有尺子再动刀。交付：

- `eval/rag/corpus/`：19 篇中文语料 = 8 篇主语料（多级标题、表格、无标题纯文本、易混淆主题对）+ 8 篇同域干扰文档（不回答任何查询、专造跨文档混淆）+ 3 篇长文档（十组件运维手册 / 多行业研报 / 六模块产品手册）。长文档是判别力的主来源：**手册型「匿名同形句」**——模块名只在标题、正文是形状相同只差数值的参数句（十份「连接数上限为 X」），现 chunker 丢弃标题行后这些块在向量空间挤成一团，标题依赖类查询在基线只能靠正文泄漏的特征词汇勉强排序。
- `eval/rag/queries.json`：40 条「query → 期望文档 + 期望片段（snippet）」，分五类：直接事实 12（sanity 下限）、标题依赖 14（Phase 2 面包屑的判别器）、同义改写 6（rerank 受益）、表格取数 3、易混淆辨析 5。snippet 判中采用**去空白后子串包含**（中和 chunker 句间补空格的产物差异），且 snippet 不跨句（避免被块边界切开误判）。
- `eval/rag/harness.ts`：纯函数评测器（注入 embed 函数，沿用仓库 DI seam 风格）。在内存里复刻检索语义：`chunkDocument` → 嵌入 → 余弦 top-k（默认 6）+ 阈值（默认 0.3），与 `retrieve.ts` / pgvector RPC 同口径——DB 侧只是余弦排序的忠实实现，优化对象（切块/嵌入内容/rerank）全在 DB 上游，故内存评测与线上排序等价，且不污染真实 Supabase。
- 指标：**doc recall@k**（命中块属期望文档）、**snippet recall@k**（且含期望片段）、**recall@1 / recall@3**（snippet 命中的名次分布——top-6 饱和时靠名次分辨优劣）、**MRR**，另按查询类别分组输出（判别 Phase 2/4 各自的增益来源）。
- `eval/rag/run.eval.ts` + `vitest.eval.config.ts`：`npm run eval:rag` 走真实嵌入（bge-m3），嵌入结果按内容 hash 落盘缓存（`eval/rag/.cache/`，gitignore），重复跑零 API 费用；`RAG_EVAL_LABEL=xxx` 把分数写进 `eval/rag/results/<label>.json`（入库存档，跨 Phase 对比）。
- `eval/rag/harness.test.ts`：离线单测（假嵌入器），并入常规 `npm test`，焊死指标口径与 snippet 匹配规则。

**验收（已达成）**：基线落档 `eval/rag/results/baseline.json`（bge-m3，top-6，阈值 0.3）：
总体 snip@6 100% / **@1 85.0%** / @3 95.0% / **MRR 0.907**；其中标题依赖类 **@1 64% / @3 86% / MRR 0.782**（B8 排名第 5、B9 第 4），表格类 @1 67%。**排名指标（@1/@3/MRR）是后续 Phase 的主 KPI**；@6 在本语料规模下已饱和，只作解析回退的守门线。

**饱和治理记录**：首轮 8 篇语料基线全指标 100%（尺子失效）→ 加 8 篇干扰文档 + 名次指标后 @1 95.8%（仍近饱和）→ 长文档「匿名同形句」设计（混淆簇 10 份 > topK 6）后 @1 85% / heading 类 64%，判别力达标。教训：小语料上嵌入检索本身极强，评测集的难度必须来自**文档内部**的结构性混淆，堆跨文档干扰收效有限。

### Phase 1 — anydoc 换解析引擎（已完成，2026-08-17）

- `@firecrawl/anydoc@0.1.9`（napi 预编译，无 WASM 发行版）作为唯一结构化抽取器（`extract/anydoc.ts`），
  收 docx/xlsx/pptx/pdf/csv；**旧 mammoth/turndown/exceljs/unpdf 四抽取器直接删除，不留降级**（用户决策）。
  txt/md 仍走 `text.ts`（anydoc 不收纯文本；解码 + 乱码闸门语义不变）。
- 白名单扩为七类（+pptx/csv），`SourceType`/`MIME_BY_FORMAT`/`UPLOAD_ACCEPT`/体积分档（csv 归文本档）随动；
  白名单错误文案改从 `SUPPORTED_UPLOAD_EXTENSIONS` 生成（`UNSUPPORTED_TYPE_MESSAGE`），消除双份硬编码。
- 契约保持：`ExtractResult`/质量闸门/派生 `.md` 不动（`pageCount` 字段删除——无任何使用点）。
  空内容闸门必须保留：anydoc 对空 docx/空 sheet 返回空串而非报错。
  错误映射：`unsupported`+pdf → 扫描件文案（anydoc 原生判定无文字层，替代旧的每页字符数启发式）；
  `encrypted`/`resourceLimit`/`malformed` 各有用户可读文案。
- 保真度实测提升：docx 表格从「降级+警告」变成真 GFM 表（含合并单元格）；PDF 能按字号版式重建标题层级；
  xlsx 竖线转义/换行折叠 anydoc 原生保证。踩坑记录：anydoc 的 PDF 解析要求合法 xref 表
  （旧手写 fixture 会判 malformed，测试里换成偏移精确计算的构造器）；`formatFromExtension` 只认
  纯扩展名，传文件名要用 `formatFromPath`；csv 无签名必须显式传格式。
- 部署验证（sharp 前科的针对性排查）：`serverExternalPackages` 加 `@firecrawl/anydoc`；
  临时开 `output:"standalone"` 实测 outputFileTracing 正确拷带 linux-x64 gnu/musl 平台包，
  并在 standalone 目录内实际加载转换成功（验证后还原，standalone 仍只在 test 分支启用）。
  lockfile 新增条目全部 resolved 指向 npmmirror（CI runner 不通 npmjs）。
- 依赖净值：删 mammoth/turndown/@types/turndown；unpdf（导出 PDF 测试的验证工具）与
  exceljs（xlsx fixture 构造器）降为 devDependencies。
- 验收：extract+route 66 用例全绿（anydoc 14 个新用例覆盖五格式+错误映射+空内容闸门）；
  全量 867 用例通过；tsc/eslint 干净；`next build` 通过。

### Phase 2 — 结构化切块（已完成，2026-08-17）

- `chunk.ts` 重写：标题**层级栈**产出面包屑 `metadata.headingPath`（`heading` 保留最内层，向后兼容）；
  新增 `embeddingText = 面包屑 > 路径\n内容` 作为**送嵌入的唯一口径**（`content` 保持原文，展示/引用不变）；
  **节边界强制分块**（chunk 绝不跨标题节，面包屑对整块恒真；节切换不带 overlap）；
  **表格原子段**（行间换行保留、整表优先同块，超预算按行分片且每片复用表头，行绝不拦腰切）。
- 接线：`ingest.ts` 的嵌入与 `content_hash` 都改用 `embeddingText`（旧口径历史向量自然失效，
  重传即重建，无迁移脚本）；`retrieve.ts`/`ChunkRow` metadata 类型随动；chat 路由引用标注升级为
  面包屑章节名（`sectionOf`：headingPath 连接，回落 heading）；评测 harness 同口径跟进。
- **评测验收（vs 基线）**：总体 @1 85%→**95%**、@3 95%→97.5%、MRR 0.907→**0.967**；
  **heading 类 @1 64%→93%（MRR 0.782→0.940）**——「匿名同形句」判别器如设计预期被面包屑解开；
  table 类 @1 67%→**100%**（表格原子化 + 面包屑）；零 miss；仅 A6/B8 名次各降一位（仍在 top-6）。
  残余难点 B8（十个同形告警句，组件名区分度低）留给 Phase 4 rerank。
- 测试：chunk 新增 10 个结构化用例（面包屑/栈回退/节边界/跨节 overlap 禁止/表格三态）+
  ingest 口径断言；全量 878 用例、tsc、eslint 通过。

### Phase 3 — 父节回填（已完成，2026-08-17）

- `fulltext.ts` 新增 `extractSection`（按 headingPath 抽节子树：至下一个同级/更高级标题止，
  与 chunk.ts 标题栈同语义）与 `expandChunksToSections`（命中块 → 回填所在节，同节多命中合并
  占首位取最高相似度；节超阈值 `RAG_SECTION_MAX_TOKENS`（默认 2000）/md 缺失/节找不到 → 保留
  原块降级；`doc:` 整篇合成项与无 headingPath 的前言块自动透传）。
- chat 路由：knowledge_search 链为 `retrieveChunks → expandSmallDocsToFulltext →
  expandChunksToSections → formatChunksForModel`，两级回填**共享一份 md 下载缓存**
  （`downloadExtractMd` 提取为公共件），一个文档只下载一次。
- **评测的诚实结论**：加了长节文档（单节 600+ 字被切两块、答案句在节尾）与 2 条 section 类
  查询后，回填前后检索指标完全持平——**Phase 2 的面包屑已把该场景解决大半**（长节每个分块的
  嵌入都带节名，节尾块可被直接查中）。回填的真实增量是：(a) 喂给模型的**上下文完整性**——答案
  句连同全节限定条件（例外条款、起算方式）一起进上下文；(b) 真实长文档中答案块未进 top-k、
  但同节兄弟块进了时的兜底。此两者是回答质量收益，小评测集测不出名次差；section 类查询与
  harness 的 `sectionExpand` 开关留作回归守门（回填若破坏排序/去重，expanded 指标会低于 base）。
- 测试：fulltext 新增 10 用例（extractSection 五态 + expandChunksToSections 五态）+
  harness 内存版 2 用例；chat 路由 mock 补齐；全量 890 用例、tsc、eslint 通过。

### Phase 4 — rerank（已按决策门关闭，2026-08-17，经用户确认）

原设计：召回 top-20 → SiliconFlow bge-reranker → 取 top-6，显式超时 + 失败降级原序。
决策门是「视 Phase 2/3 跑分决定」，数据给出的答案：**snippet@6 已 100%**（模型拿到的 6 条
上下文必含答案）、@1 已 95.2%。rerank 优化的是 6 条内部排序（对同时读全部 6 条的模型几乎
无感）与「从 top-20 挑更好的 6 条」（@6 满分时无提升空间），而代价是用户等待链路上多一跳
外部调用。**收益/成本不成立，关闭。**

**重启触发条件**：真实语料上出现 snippet@6 缺口（评测集扩充或用户反馈「检索不到」的实例
落评测后 @6 < 100%）时，按原设计启动，验收指标即当时的 @6 缺口。

### 不做

跨文档关系层 / GraphRAG / 实体图谱。

## 最终成果（2026-08-17 收口）

- **评测体系**：20 篇语料 / 42 条五类查询 / 内存复刻线上检索口径的 harness；
  `RAG_EVAL_LABEL=<label> npm run eval:rag` 跑分落档 `eval/rag/results/`，嵌入内容寻址缓存。
- **解析引擎**：anydoc 独家承接 docx/xlsx/pptx/pdf/csv → GFM markdown（白名单七类），
  表格/标题/合并单元格保真，扫描件原生判定；standalone 追踪实测通过。
- **检索质量**：@1 85%→**95.2%**、MRR 0.907→**0.968**、heading 类 @1 64%→**93%**、
  table 类 →**100%**、snippet@6 恒 100%；面包屑进嵌入 + 节边界分块 + 表格原子段是主要来源。
- **上下文质量**：小文档整篇回填 + 大文档父节回填（共享 md 缓存），答案连同全节限定条件进上下文。
- 三轮「评测集饱和治理」与「Phase 3 检索指标持平」的诚实记录见各 Phase 小节——尺子的判别力
  和每一分收益的真实来源都可追溯。

## 里程碑

| 日期 | 阶段 | 一句话 |
| --- | --- | --- |
| 2026-08-17 | 计划确认 | 方案评估收敛为 5 Phase，关系层砍除 |
| 2026-08-17 | Phase 0 完成 | 19 篇语料 / 40 条查询 / harness + 跑分入口；两轮加难治理饱和后基线落档（@1 85%，heading 类 64%） |
| 2026-08-17 | Phase 1 完成 | anydoc 替换全部结构化抽取器（无降级，用户决策）；白名单扩 pptx/csv；standalone 追踪实测通过 |
| 2026-08-17 | Phase 2 完成 | 面包屑进嵌入文本 + 节边界分块 + 表格原子段；@1 85%→95%，heading 类 64%→93%，table 类 →100% |
| 2026-08-17 | Phase 3 完成 | 父节回填（共享 md 缓存、同节合并、全降级路径）；检索指标持平——价值在上下文完整性，机制由单测焊死 |
| 2026-08-17 | 计划收口 | Phase 4 按决策门关闭（@6 已满分，收益/成本不成立，经用户确认）；重启条件：真实语料出现 @6 缺口 |
