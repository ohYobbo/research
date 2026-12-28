-- 热榜快照：hot_snapshots（Phase 4「选题层」）
--
-- 本项目**第一张全局共享表**——此前所有业务表都按 user_id 做 owner-only 隔离，
-- 这张表所有登录用户读同一份数据。因此写入权限必须收到最紧：
-- 只有服务端持有 service_role key 的路径能写，任何登录用户都写不进来。
--
-- 为什么不能用「authenticated 可 insert」代替 service-role：
-- 快照会被读进模型上下文（热榜标题是平台 UGC，属不可信外部数据）。若任一登录用户
-- 能往全局表塞任意 payload，等于给了所有人一个**共享的 prompt 注入投放点**——
-- 一次投毒污染全站所有人的上下文。owner-only 表没有这个问题，全局表有。
--
-- 应用方式：Supabase 控制台 → SQL Editor 粘贴执行（本仓库无 migration 框架，手动应用）。

create table if not exists public.hot_snapshots (
  id            uuid primary key default gen_random_uuid(),
  -- 平台代号：baidu | bilibili | douyin | kuaishou | toutiao | weibo | zhihu | xiaohongshu
  platform      text not null,
  -- **快照数据本身所属的日期**（Asia/Shanghai），不是抓取日期。
  -- 实时榜（hotSpot 七平台）两者相同；小红书日榜上游有滞后（实测 D-1，且会漂），
  -- 存的是上游 rankDate。按数据日期做键，「连续在榜天数」才数的是真实天数，
  -- 不会因为滞后从 1 天漂到 2 天就把同一份数据记成连续两天。
  captured_date date not null,
  -- 上游端点，便于溯源与将来换源时区分口径
  source        text not null,
  -- 归一化后的榜单条目数组 [{ rank, title, url, hotValue, ... }]
  items         jsonb not null,
  item_count    int not null default 0,
  -- 我们实际抓到它的时刻，用于判定 stale（数据日期判不了「今天抓过没有」）
  fetched_at    timestamptz not null default now(),

  constraint hot_snapshots_platform_date_key unique (platform, captured_date),
  constraint hot_snapshots_items_is_array check (jsonb_typeof(items) = 'array'),
  -- 空榜绝不允许落库：上游对「今天」的日榜会返回 code=2000 但 0 条（静默空，不是报错），
  -- 配合 on conflict do nothing 会把空榜永久焊死在那一天、再也补不回来。
  -- 应用层已挡一道，这里是数据库层的纵深防御。
  constraint hot_snapshots_not_empty check (item_count > 0)
);

-- 「某平台最近一天」走 unique 索引即可（platform 是前导列）；
-- 「某天全平台」与趋势回看要按日期扫，单独给一个。
create index if not exists hot_snapshots_captured_date_idx
  on public.hot_snapshots (captured_date desc);

alter table public.hot_snapshots enable row level security;

-- 登录用户只读。**刻意不建 insert/update/delete 策略**——没有策略 = RLS 下无人可写，
-- 只有 bypass RLS 的 service_role 能写。这不是遗漏，是本表的安全模型本身。
drop policy if exists hot_snapshots_read_authenticated on public.hot_snapshots;
create policy hot_snapshots_read_authenticated on public.hot_snapshots
  for select to authenticated using (true);

-- RLS 之上仍需表级 grant。anon 显式不给：未登录不需要看热榜，少一个对外面。
revoke all on public.hot_snapshots from anon;
grant select on public.hot_snapshots to authenticated;
grant select, insert on public.hot_snapshots to service_role;

-- ── 两个只读 RPC ────────────────────────────────────────────────────────────
-- 都是 stable + **非 security definer**：RLS 照常生效，函数不是绕过隔离的后门
-- （与 match_document_chunks 同一路子）。

-- 1) 每平台最新一条快照。PostgREST 表达不了「按组取 1」，用 distinct on 一次拿全，
--    否则要么每平台发一次请求，要么拉一个时间窗回来在 JS 里去重（白传几百 KB）。
create or replace function public.hot_snapshots_latest()
returns setof public.hot_snapshots
language sql
stable
as $$
  select distinct on (platform) *
  from public.hot_snapshots
  order by platform, captured_date desc
$$;

-- 2) 回看窗口内的**标题清单**（不含 url/热度等），供「连续在榜天数」计算。
--    只投影标题是关键：算连续在榜只需要标题，把 items 整包拉回来是几百 KB 的白流量。
--    lookback_days 夹到 [1,30]，防止调用方要求全表回看。
create or replace function public.hot_snapshot_titles(lookback_days int default 7)
returns table (platform text, captured_date date, titles jsonb)
language sql
stable
as $$
  select s.platform,
         s.captured_date,
         (select coalesce(jsonb_agg(elem->>'title'), '[]'::jsonb)
            from jsonb_array_elements(s.items) as elem) as titles
  from public.hot_snapshots s
  where s.captured_date >=
        ((now() at time zone 'Asia/Shanghai')::date
         - least(greatest(coalesce(lookback_days, 7), 1), 30))
  order by s.captured_date desc
$$;

revoke execute on function public.hot_snapshots_latest() from public, anon;
revoke execute on function public.hot_snapshot_titles(int) from public, anon;
grant execute on function public.hot_snapshots_latest() to authenticated;
grant execute on function public.hot_snapshot_titles(int) to authenticated;
