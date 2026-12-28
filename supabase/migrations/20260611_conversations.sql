-- 会话历史：conversations 表 + owner-only RLS + 列表索引
--
-- 【补录说明】此 SQL 于 2026-06-11 前后在 Supabase 控制台手动执行（见
-- doc/plans/v1/历史记录功能.md），本文件为版本化补录，供审计与新环境重建。
-- 全站的会话越权防线（别人读不到/改不到你的会话）完全依赖本文件的四条策略。

create table if not exists public.conversations (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title      text not null,            -- 会话首问（截断），仅列表展示
  messages   jsonb not null,           -- 完整 ChatMessage[]（user/assistant 轮次）：续聊的无损上下文，也是渲染最后答案的来源
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.conversations enable row level security;

create policy "conversations_select_own" on public.conversations
  for select using (auth.uid() = user_id);
create policy "conversations_insert_own" on public.conversations
  for insert with check (auth.uid() = user_id);
create policy "conversations_update_own" on public.conversations
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "conversations_delete_own" on public.conversations
  for delete using (auth.uid() = user_id);

create index if not exists conversations_user_updated_idx
  on public.conversations (user_id, updated_at desc);
