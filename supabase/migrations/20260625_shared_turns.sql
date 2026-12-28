-- 分享重构：单轮分享快照表 shared_turns + 公读/自建/自删 RLS + 表级 grant，
-- 并移除旧的「整条会话分享」机制（conversations.shared 列 + select-shared 策略）。
--
-- 【补录说明】此 SQL 于 2026-06-25 前后在 Supabase 控制台手动执行（见
-- doc/plans/v1/分享重构.md），本文件为版本化补录，供审计与新环境重建。
-- 安全要点：快照与会话解耦，anon 只能读被显式定格的单轮，摸不到 conversations。

-- 单轮分享快照：分享时定格当前轮的 [user, assistant]
create table if not exists public.shared_turns (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title      text not null,            -- 该轮提问（截断），分享页/续聊标题用
  messages   jsonb not null,           -- 恰好该轮的 [user, assistant] 两条 ChatMessage
  created_at timestamptz not null default now()
);

alter table public.shared_turns enable row level security;

-- 任意人（含未登录 anon）可读：分享链接公开可看
create policy "shared_turns_select_public" on public.shared_turns
  for select using (true);
-- 仅登录用户可建自己的分享（user_id 默认 auth.uid()）
create policy "shared_turns_insert_own" on public.shared_turns
  for insert with check (auth.uid() = user_id);
-- 仅 owner 可删自己的分享
create policy "shared_turns_delete_own" on public.shared_turns
  for delete using (auth.uid() = user_id);

-- RLS 之上仍需表级 grant，确保 anon/authenticated 有权限
grant select on public.shared_turns to anon, authenticated;
grant insert, delete on public.shared_turns to authenticated;

-- 移除旧的"整条会话分享"机制：先删策略，再删列
drop policy if exists "conversations_select_shared" on public.conversations;
alter table public.conversations drop column if exists shared;
