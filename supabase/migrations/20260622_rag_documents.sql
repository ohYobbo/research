-- 文档 RAG：documents + document_chunks + 向量检索 RPC
-- 维度 1024 = 硅基流动 BAAI/bge-m3。换 1024 维的其它供应商无需改本文件，只需整库重嵌。
-- 应用方式：Supabase 控制台 SQL Editor 粘贴执行（本仓库无 migration 框架，手动应用）。

-- 1. 向量扩展
create extension if not exists vector;

-- 2. 一篇上传文档
create table if not exists public.documents (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  title        text not null,
  source_type  text not null,                          -- 'txt' | 'md'
  storage_path text,                                   -- 对象存储原文件路径
  status       text not null default 'processing',     -- 'processing' | 'ready' | 'error'
  chunk_count  int  not null default 0,
  byte_size    bigint not null default 0,
  error        text,
  created_at   timestamptz not null default now()
);

-- 3. 文档切出的片段 + 向量
create table if not exists public.document_chunks (
  id           uuid primary key default gen_random_uuid(),
  document_id  uuid not null references public.documents (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,  -- 冗余存：便于 RLS 与按用户过滤
  seq          int  not null,
  content      text not null,
  embedding    vector(1024),
  token_count  int  not null default 0,
  metadata     jsonb not null default '{}'::jsonb,     -- { heading }
  content_hash text,
  created_at   timestamptz not null default now()
);

-- 4. 索引
create index if not exists documents_user_id_idx on public.documents (user_id);
create index if not exists document_chunks_document_id_idx on public.document_chunks (document_id);
create index if not exists document_chunks_user_id_idx on public.document_chunks (user_id);
-- 向量相似度索引（HNSW，余弦）
create index if not exists document_chunks_embedding_idx
  on public.document_chunks using hnsw (embedding vector_cosine_ops);

-- 5. RLS：仅本人可见/可写自己的文档与片段
alter table public.documents enable row level security;
alter table public.document_chunks enable row level security;

drop policy if exists documents_owner_all on public.documents;
create policy documents_owner_all on public.documents
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists document_chunks_owner_all on public.document_chunks;
create policy document_chunks_owner_all on public.document_chunks
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 6. 向量检索 RPC：库内完成 user 过滤 + 余弦排序 + top-k + 阈值
--    显式传 match_user_id 作纵深防御；stable + 非 security definer，RLS 同样生效（双层过滤）。
--    先 drop 再建：改返回结构时 create or replace 无法改返回类型，必须先删旧函数。
drop function if exists public.match_document_chunks(vector, uuid, integer, double precision);

create or replace function public.match_document_chunks (
  query_embedding vector(1024),
  match_user_id   uuid,
  match_count     int default 6,
  min_similarity  float default 0.3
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
    and 1 - (c.embedding <=> query_embedding) >= min_similarity
  order by c.embedding <=> query_embedding
  limit match_count;
$$;
