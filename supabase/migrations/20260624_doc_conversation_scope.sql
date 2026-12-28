-- 文档会话级附件：documents 增 conversation_id（null=全局文档库；非 null=某会话的附件）
-- 检索 RPC 增 match_doc_ids：范围 = 全局库 ∪ 本会话附件。
-- 应用方式：Supabase 控制台 SQL Editor 整段粘贴执行（本仓库无 migration 框架，手动应用）。
-- 注：conversation_id 不加硬外键（conversations 表非本仓库迁移管理）；会话删除产生的
--     孤儿附件行为已知小限制（不会进全局库、也检索不到，等价失效），后续可补应用层清理。

-- 1. 会话归属列 + 索引
alter table public.documents
  add column if not exists conversation_id uuid;

create index if not exists documents_conversation_id_idx
  on public.documents (conversation_id);

-- 2. 检索 RPC 增 match_doc_ids 参数
--    范围 = 全局库(conversation_id is null) ∪ 本会话附件(document_id = any(match_doc_ids))
--    先 drop 旧 4 参签名（加参数属于换签名，无法直接 create or replace 覆盖旧签名）。
drop function if exists public.match_document_chunks(vector, uuid, integer, double precision);

create or replace function public.match_document_chunks (
  query_embedding vector(1024),
  match_user_id   uuid,
  match_count     int default 6,
  min_similarity  float default 0.3,
  match_doc_ids   uuid[] default '{}'::uuid[]
)
returns table (
  id             uuid,
  document_id    uuid,
  document_title text,
  seq            int,
  content        text,
  metadata       jsonb,
  similarity     float
)
language sql
stable
as $$
  select
    c.id,
    c.document_id,
    d.title as document_title,
    c.seq,
    c.content,
    c.metadata,
    1 - (c.embedding <=> query_embedding) as similarity
  from public.document_chunks c
  join public.documents d on d.id = c.document_id
  where c.user_id = match_user_id
    and c.embedding is not null
    and (d.conversation_id is null or c.document_id = any(match_doc_ids))
    and 1 - (c.embedding <=> query_embedding) >= min_similarity
  order by c.embedding <=> query_embedding
  limit match_count;
$$;
