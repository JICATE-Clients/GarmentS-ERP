-- 0942 — AI billing (MD decision 2026-11-27): the client pays for AI by tokens × a
-- margin multiplier. Two halves, deliberately separated:
--
--   ai_usage             — the REAL tokens of every Claude call, written by the server.
--   ai_billing_settings  — the multiplier and the price per 1,000 billable tokens, set by
--                          the SOFTWARE PROVIDER, never by the client.
--
-- Neither table has a policy: RLS on with no policy means no logged-in user (not even the
-- client's own Super Admin) can read or write either one through the API. Only the server,
-- with the service-role key, reaches them — and the screens hand the client the billable
-- figure only, never the real count or the multiplier.

create table if not exists public.ai_usage (
  id                 uuid primary key default gen_random_uuid(),
  created_at         timestamptz not null default now(),
  feature            text not null check (feature in ('po_import', 'smart_reply')),
  model              text not null,
  input_tokens       integer not null default 0 check (input_tokens >= 0),
  output_tokens      integer not null default 0 check (output_tokens >= 0),
  cache_read_tokens  integer not null default 0 check (cache_read_tokens >= 0),
  cache_write_tokens integer not null default 0 check (cache_write_tokens >= 0),
  -- who asked; null when the caller is unknown. Not an FK: a usage row outlives a user.
  user_id            uuid
);
create index if not exists ai_usage_created_at_idx on public.ai_usage (created_at);

alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;

-- One row (id = true), the same shape as app_rules (0881).
create table if not exists public.ai_billing_settings (
  id              boolean primary key default true check (id),
  multiplier      numeric(6,2)  not null default 2   check (multiplier >= 1 and multiplier <= 100),
  -- INR per 1,000 BILLABLE tokens (billable = real × multiplier).
  price_per_1k    numeric(12,4) not null default 0  check (price_per_1k >= 0),
  updated_at      timestamptz not null default now(),
  updated_by      text
);
insert into public.ai_billing_settings (id) values (true) on conflict (id) do nothing;

alter table public.ai_billing_settings enable row level security;
revoke all on public.ai_billing_settings from anon, authenticated;

-- Monthly totals per feature, summed in SQL so the screen never reads every usage row
-- (AGENTS.md: a whole-table read stops at 1000 rows). Service role only.
create or replace function public.ai_usage_summary(p_from timestamptz, p_to timestamptz)
returns table (
  feature            text,
  model              text,
  calls              bigint,
  input_tokens       bigint,
  output_tokens      bigint,
  cache_read_tokens  bigint,
  cache_write_tokens bigint
)
language sql
stable
set search_path = public
as $$
  select u.feature, u.model, count(*),
         coalesce(sum(u.input_tokens), 0), coalesce(sum(u.output_tokens), 0),
         coalesce(sum(u.cache_read_tokens), 0), coalesce(sum(u.cache_write_tokens), 0)
  from public.ai_usage u
  where u.created_at >= p_from and u.created_at < p_to
  group by u.feature, u.model
  order by u.feature, u.model;
$$;

-- Both grants a new function is born with (AGENTS.md "Function grants"), plus authenticated:
-- only the service role may call it.
revoke all on function public.ai_usage_summary(timestamptz, timestamptz) from public, anon, authenticated;
