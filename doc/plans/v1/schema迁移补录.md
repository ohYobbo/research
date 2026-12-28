# schema 迁移补录与文档对齐

> 分支：`feature/v1/schema迁移补录`
> 背景：架构审查发现 conversations / shared_turns 两张核心表的建表 SQL 与 RLS 只存在于计划文档和 Supabase 控制台——整个会话越权防线与「匿名只能读快照」的正确性押在不可审计的手工配置上，代码侧无法核对、新环境重建可能漏执行。

## 迁移补录（`supabase/migrations/`）

- `20260611_conversations.sql`：conversations 表 + owner-only 四策略（select/insert/update/delete）+ `(user_id, updated_at desc)` 索引。SQL 取自 `doc/plans/v1/历史记录功能.md`，文件头注明「线上已手动应用，此为版本化补录」。
- `20260625_shared_turns.sql`：shared_turns 快照表 + 公读/自建/自删策略 + 表级 grant + 移除旧整会话分享（`shared` 列、select-shared 策略）。SQL 取自 `doc/plans/v1/分享重构.md`。
- 命名按**原始应用时间**排序，与既有 20260622/20260624 文件形成正确的重建顺序。

## 文档对齐

- `supabase/README.md`：迁移清单补全（此前漏登记 `20260624_doc_conversation_scope.sql`），新增「清单即部署手册、须按序执行」的说明与补录核对提示。
- `.env.example`：补齐 `EMBEDDING_*` / `RAG_*` 全组变量（此前只在 supabase/README 有记载，两处环境变量文档已漂移）。默认值逐一与代码核对（embed.ts / retrieve.ts / documents route）。
- `src/lib/history/conversations.ts`：修正引用已删除 RLS 策略（select-shared）的过期注释——显式 user_id 过滤保留，但理由更新为纵深防御。

## 待人工确认

- [ ] Supabase 控制台核对线上策略与补录文件一致（Database → Policies）：conversations 仅剩 owner-only 四策略、旧 `conversations_select_shared` 确已删除、`shared` 列确已移除。

## 变更记录

| 日期 | 阶段 | 总结 |
| --- | --- | --- |
| 2026-07-03 | 一次落地 | 两张核心表 SQL 补录进版本控制，README 清单补全，.env.example 变量组对齐 |
