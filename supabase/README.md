# supabase

本仓库未接入 Supabase CLI / migration 框架，schema 历来在控制台维护。`migrations/` 下的
SQL 是**手动应用**的版本化记录，便于回溯。对「手动应用」模式而言，**下方清单即部署手册**：
新环境重建须按文件名顺序逐个执行，漏一条就缺一块安全边界（RLS）或功能。

## 应用方式

1. Supabase 控制台 → SQL Editor → 粘贴 `migrations/<file>.sql` 执行。
2. 文档 RAG 还需 `documents` 这个 **Private bucket** + 按用户隔离的 RLS：
   - 跑 `migrations/20260622_rag_storage.sql`（建桶 + 策略），或在 Storage 面板手动建同名 Private bucket 再补策略。
   - **路径约定**：原文件对象 name 形如 `{user_id}/{document_id}.{ext}`，首层文件夹即 user_id；`documents.storage_path` 存该 name。此外每篇另存一份解析后的归一化 markdown `{user_id}/{document_id}.extract.md`（二进制原文 chat 无法直接读，用它做「全文投喂」与将来重分块）。上传接口必须按此写路径，RLS 才能按用户隔离。

## migrations

| 文件 | 内容 |
|---|---|
| `20260611_conversations.sql` | 会话历史：`conversations` 表 + owner-only RLS 四策略 + `(user_id, updated_at desc)` 索引（补录：原为控制台手动执行） |
| `20260622_rag_documents.sql` | 文档 RAG：`documents` + `document_chunks`（`vector(1024)`，bge-m3）+ HNSW 索引 + RLS + `match_document_chunks` 检索 RPC |
| `20260622_rag_storage.sql` | 原文件对象存储：Private bucket `documents` + 按 `auth.uid()` 文件夹隔离的 RLS 策略 |
| `20260624_doc_conversation_scope.sql` | 文档会话域：`documents.conversation_id` 列 + `match_document_chunks` 换带 `match_doc_ids` 参数的签名 |
| `20260625_shared_turns.sql` | 分享重构：单轮快照表 `shared_turns`（公读/自建/自删 RLS + grant），移除旧整会话分享（`shared` 列与 select-shared 策略）（补录：原为控制台手动执行） |
| `20260703_chunk_hash_reuse.sql` | 嵌入复用：`document_chunks (user_id, content_hash)` 索引，上传时按 hash 复用已有向量（同内容分块不再计费嵌入） |
| `20260727_hot_snapshots.sql` | 热榜快照：`hot_snapshots` 表（`unique(platform, captured_date)`）+ **只读 RLS**（刻意无 insert 策略，只有 service_role 能写）+ 两个只读 RPC `hot_snapshots_latest` / `hot_snapshot_titles` |

### `hot_snapshots`：本项目第一张全局共享表（部署时要多做一件事）

此前所有业务表都按 `user_id` 做 owner-only 隔离，这张表**所有登录用户读同一份数据**，因此：

1. **写入需要 service-role**。应用侧要配 `SUPABASE_SERVICE_ROLE_KEY`（控制台 → Settings → API →
   `service_role` secret）。不配不会报错，只是热榜**只读不更新**（读已有快照）。
2. **不要**为了省掉 service-role 而给 authenticated 加 insert 策略。快照会被读进模型上下文
   （热榜标题是平台 UGC），任一登录用户能往全局表塞 payload 就等于所有人共用一个
   **prompt 注入投放点**——一次投毒污染全站上下文。owner-only 表没有这个问题，全局表有。
3. **service-role key 的攻击面**：无视一切 RLS、可读写整库，泄露 = 全部用户数据泄露且可篡改。
   约束见 `src/lib/supabase/admin.ts` 的模块注释（env 名不带 `NEXT_PUBLIC_`、运行时断言禁止
   在浏览器调用、只写不代读用户数据）。唯一的「service-role 读」例外是定时兜底端点
   `POST /api/hot/refresh`——它没有用户会话，且读的是不含用户数据的公共表。
4. 表上有 `check (item_count > 0)`：上游对「今天」的小红书日榜会返回 `code=2000` 但 0 条
   （静默空），配合 `on conflict do nothing` 一旦写进去就把空榜永久焊死在那天。应用层已挡一道，
   这个约束是数据库层的纵深防御，**不要删**。

> 两个补录文件与线上实际策略的一致性需在控制台核对一次（Database → Policies）：
> 重点确认 `conversations` 仅剩 owner-only 四策略、旧 `conversations_select_shared` 已删除。

## 环境变量（应用侧 `.env`）

```
EMBEDDING_API_KEY        # 有则大文档切块入 RAG（knowledge_search）；无则仅「全文投喂」（小文档全文进上下文），上传不再被拦
EMBEDDING_BASE_URL       # 默认 https://api.siliconflow.cn/v1
EMBEDDING_MODEL          # 默认 BAAI/bge-m3
EMBEDDING_DIM            # 默认 1024（须与 vector(N) 一致）
RAG_TOP_K                # 默认 6
RAG_MIN_SIMILARITY       # 默认 0.3
RAG_CHUNK_TOKENS         # 默认 500
RAG_CHUNK_OVERLAP        # 默认 80
RAG_MAX_DOC_BYTES        # 文本(txt/md)单文件上限，默认 2MB
RAG_MAX_BINARY_BYTES     # 二进制(docx/xlsx/pdf)单文件上限，默认 10MB
RAG_MAX_DOCS_PER_USER    # 每用户文档数上限
RAG_FULLTEXT_MAX_TOKENS  # 全文投喂阈值，默认 6000（归一化文本 ≤ 走全文投喂，> 走 RAG）
```

热榜（`hot_snapshots`）相关：

```
SUPABASE_SERVICE_ROLE_KEY   # 有则热榜能自动抓取入库；无则只读已有快照（降级，不报错）
REDFOX_API_KEY              # 抓取上游；与写作对标工具共用同一个 key
HOT_REFRESH_TOKEN           # 定时兜底端点 POST /api/hot/refresh 的 Bearer 令牌，不配则该端点 404
```

其余可调项（调用上限、滞后回看天数、抓取冷却与时间预算）见 `.env.example` 的「热榜 / 选题」段。
