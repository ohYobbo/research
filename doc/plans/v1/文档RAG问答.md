# 文档 RAG 问答（用户上传大文档 → 检索增强作答）

## 背景与目标

让用户上传自己的文档（公网查不到、体量可能较大），助手基于文档内容作答并给出引用。
用户文档无法预先策展成 skill，是这个 research 助手唯一站得住的 RAG 场景。

核心闭环：**上传时**把文档切块、嵌入、连同向量存进库（一次性重活）；**提问时**把问题嵌成
向量、在库里按相似度搜出最相关的几段、塞进 context 让 DeepSeek 带引用作答（每次轻活）。
embedding 模型负责「找」，DeepSeek 负责「答」，两者是不同模型。

复用本仓库已建好的三块基建：agent 工具循环（`knowledge_search` 与 `web_search` 并列）、
`[n]` 全局引用编号、注入防护数据围栏（上传文档同样可能藏注入，retrieved chunk 照样包裹）。

## 决策

### 已锁定

- **语料**：用户上传文档，按 user_id 严格隔离（RLS + 查询显式过滤，记 [[rls-shared-select-leak]] 的教训）。
- **检索接入方式**：工具式 `knowledge_search`，挂进现有 agent 循环，模型自行决定何时查文档库 / 何时 `web_search`。
- **向量库**：Supabase pgvector（已有 Supabase，不引新基建）。
- **原文件存储**：原文件进对象存储（Supabase Storage），Postgres 只放 chunk + 向量 + 元数据 —— 这是最省库资源的拆法。
- **生命周期**：删文档级联删 chunk（ON DELETE CASCADE）+ 每用户配额，从 day 1 就摁住「无限堆积」这个唯一真风险。

### 已定（2026-06-22 确认）

- **文档敏感度**：不敏感 → 走托管方案（无需内网自托管）。
- **Embedding**：**硅基流动（SiliconFlow）`BAAI/bge-m3`，1024 维**，OpenAI 兼容 `/embeddings`，复用现有 `openai` SDK（换 baseURL + key）。
  - **统一锁 1024 维**：日后切「百炼 1024」或「内网自托管 bge-m3」时 `vector(1024)` 列不动，只需整库重嵌一次，不锁死供应商。
- **v1 范围**：thin slice（见下）。

## 数据流

```
写入（上传时，一次性）
  原文件 → 对象存储；解析成纯文本(带结构) → 分块(N 块) → 批量嵌入 → 落库(文本+向量+元数据) → 建/更新 HNSW 索引
读取（每次提问）
  用户问题 → 同一 embedding 模型 → 查询向量 → pgvector 相似度搜索(WHERE user_id + top-k + 阈值)
          → 取回 k 段 chunk → 套 [n] 编号 + 注入围栏 → DeepSeek 读片段+问题 → 带引用作答
```

匹配发生在数据库的数值向量运算里，**无 LLM 参与**；LLM 只在最后读取已检索片段。

## 实施要点（按模块）

### 数据层（Supabase pgvector）

- 开 `pgvector` 扩展；建 `documents` 与 `document_chunks` 两表（结构见下）。
- 两表都开 RLS：`user_id = auth.uid()`；服务端查询**额外**显式带 user_id 过滤（纵深防御）。
- 索引：`document_chunks.embedding` 建 HNSW（`vector_cosine_ops`）；`user_id` / `document_id` 建 btree。
- 相似度检索走一个 SQL RPC `match_document_chunks(query_embedding, match_user_id, match_count, min_similarity)`，
  在库内完成「user 过滤 + 向量排序 + top-k + 阈值」，supabase-js 用 `.rpc()` 调。
- **schema 落进仓库**：新建 `supabase/` 目录存这套 SQL（现状 schema 没进版本控制，RAG 表别再裸奔）。

### 摄取管线（ingestion）

- 上传接口 `POST /api/documents`（需登录）：原文件存 Storage → 建 `documents` 行(status=processing) →
  解析 → 分块 → 批量嵌入 → 插入 chunks → status=ready；失败置 error 并清理。
- **解析**：v1 只收 `.txt` / `.md`（纯文本，无需二进制解析）；PDF/docx 留到后续（需加解析库）。
- **分块**（`src/lib/rag/chunk.ts`，纯函数、可 TDD）：按结构(标题/空行)切，token 上限 + overlap，
  **中文按句/标点切不按空格**，不切断句子/表格。分块质量是 RAG 生死线，重点测。
- **嵌入**（`src/lib/rag/embed.ts`）：经 `openai` SDK 走 OpenAI 兼容 `/embeddings`，批量；可注入 client 供测试（仿 `tavily.ts`）。

### 检索工具（接 agent 循环）

- `route.ts` 在 RAG 启用（env 有 embedding key）时注册 `knowledge_search` 工具，与 `web_search` 并列。
- handler：嵌问题 → 调 `match_document_chunks`(带 user_id) → 取 chunk → 复用「全局来源登记表 + `[n]` 编号 +
  `wrapUntrusted` 注入围栏」格式化成 tool 消息（与 `formatSearchForModel` 同构，新增 `formatChunksForModel`）。
- system prompt 增一段：何时查文档库 vs 何时联网。

### 引用 / UI

- `SourceRef` 加 `kind?: "web" | "doc"` 及 doc 字段（docTitle、section/页）；`citation.tsx` 对 doc 来源渲染
  「文件名 / 章节」标签（内部文档无 url），点击打开文档预览 / 定位片段（v1 可先只给标题 tooltip + 打开原文件）。
- 文档管理面板（最小）：上传、列表、状态(processing/ready/error)、删除。

### 安全与配额

- retrieved chunk 套 `untrusted.ts` 注入围栏（上传文档可能藏注入）。
- RLS + 显式 user_id 过滤；删文档级联删 chunk + 删 Storage 原文件。
- 每用户配额：文档数 / 单文件大小 / 总量上限，超限拒绝上传。

## 数据结构（最终落地形态）

```sql
-- documents：一篇上传文档
id            uuid pk
user_id       uuid  -- = auth.uid()
title         text
source_type   text  -- 'txt' | 'md'（v1）
storage_path  text  -- 对象存储里的原文件路径
status        text  -- 'processing' | 'ready' | 'error'
chunk_count   int
byte_size     bigint
error         text null
created_at    timestamptz

-- document_chunks：文档切出的片段 + 向量
id            uuid pk
document_id   uuid  -- fk documents(id) ON DELETE CASCADE
user_id       uuid  -- 冗余存，便于 RLS 与按用户过滤
seq           int   -- 片段顺序
content       text  -- 片段原文（喂模型 + 展示）
embedding     vector(1024)  -- 维度随选定的 embedding 模型，定了即锁
token_count   int
metadata      jsonb -- { heading, section, page? }
content_hash  text  -- 去重防重复嵌入
created_at    timestamptz
```

```ts
// SourceRef 扩展（types.ts）：web 与 doc 两类来源共用 [n] 渲染
interface SourceRef {
  index: number;
  title: string;
  url?: string;          // web 来源
  kind?: "web" | "doc";
  docId?: string;        // doc 来源
  section?: string;      // doc 来源：章节/页
  publishedDate?: string;
}
```

## 环境变量

```
EMBEDDING_API_KEY        # 有则启用 RAG；无则 knowledge_search 不注册（行为同现状）
EMBEDDING_BASE_URL       # OpenAI 兼容端点，如 https://api.siliconflow.cn/v1
EMBEDDING_MODEL          # 如 BAAI/bge-m3
EMBEDDING_DIM            # 如 1024（须与 vector(N) 一致）
RAG_TOP_K                # 默认 6
RAG_MIN_SIMILARITY       # 默认 0.3，弱匹配丢弃
RAG_CHUNK_TOKENS         # 默认 500
RAG_CHUNK_OVERLAP        # 默认 80
RAG_MAX_DOC_BYTES        # 单文件上限
RAG_MAX_DOCS_PER_USER    # 每用户文档数上限
```

## v1 thin slice（先跑通闭环，验证 5 个最易翻车点）

要验证的 5 点：嵌入维度对齐、RLS 按用户过滤、工具接入 agent 循环、doc 引用渲染、注入围栏。

- **IN**：`.txt`/`.md` 上传（+ 直接贴文本）；原文件进 Storage；分块 + bge-m3 嵌入；pgvector 存储（RLS + 配额 + 级联删除）；
  `knowledge_search` 工具复用 `[n]` + 注入围栏；最小文档列表 UI（上传/列表/状态/删除）；doc 来源引用标签。
- **OUT（后续）**：PDF/docx 解析、rerank、混合检索(向量+关键词)、query 改写、超大文档后台异步任务、
  chunk 级深链预览、自动化评测。

## 风险与对策

| 风险 | 对策 |
|---|---|
| embedding 供应商不可达 / 维度锁死 | 先定供应商再建表；env 配 baseURL+model+dim，留 OpenAI 兼容口便于切换（切换需整库重嵌） |
| 大文档摄取耗时（route 超时） | v1 用配额限单文件大小；超大文档的后台异步队列留后续 |
| pgvector 未启用 | 需 Supabase 控制台开扩展（你来操作或我给 SQL） |
| RLS 漏配导致跨用户泄露 | 两表 RLS + 服务端显式 user_id 过滤 + RPC 内再带 user_id；按 [[rls-shared-select-leak]] 自查 |
| 分块切坏导致检索差 | chunk 模块纯函数重点 TDD；中文按句切、留 overlap、不断句 |

## 测试策略（TDD，红→绿）

- `src/lib/rag/chunk.test.ts`：结构切分、token 上限、overlap、中文按句、不断句、表格/代码不拦腰。
- `src/lib/rag/embed.test.ts`：注入桩 client，批量请求、维度校验、错误兜底。
- `route.test.ts`：`knowledge_search` 注册条件、检索结果套 `[n]` + 注入围栏、user_id 过滤透传、无 key 不注册。
- 检索质量：维护一个小手测集（query→期望片段）量 recall@k，非自动化。

## 里程碑

| 日期 | 阶段 | 总结 |
|---|---|---|
| 2026-06-22 | 规划 | 确定「用户上传文档 + pgvector + 工具式检索 + 复用 [n]/注入围栏」架构；embedding 定硅基流动 bge-m3 / 1024 维，v1 走 thin slice |
