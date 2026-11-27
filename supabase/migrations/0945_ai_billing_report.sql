-- 0945 — AI Billing as a report (user 2026-11-27: "agent wise, date wise … filter … input and
-- output token clearly with USD and INR both").
--
-- 1. ai_billing_settings.usd_inr_rate — the rate Our Cost (Anthropic bills in USD) is shown
--    in rupees at. NULL until the provider sets it: a default would be a guessed exchange
--    rate printed as fact, so the page shows "—" in every INR cost cell until it is entered.
-- 2. ai_usage_daily() — usage summed per IST day × feature × model, so the page reads a few
--    dozen rows rather than every call (AGENTS.md: a whole-table read stops at 1000 rows).
--    Service role only, like ai_usage_summary (0942).

alter table public.ai_billing_settings
  add column if not exists usd_inr_rate numeric(10,4) check (usd_inr_rate is null or usd_inr_rate > 0);

create or replace function public.ai_usage_daily(p_from timestamptz, p_to timestamptz)
returns table (
  day                date,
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
  select (u.created_at at time zone 'Asia/Kolkata')::date as day,
         u.feature, u.model, count(*),
         coalesce(sum(u.input_tokens), 0), coalesce(sum(u.output_tokens), 0),
         coalesce(sum(u.cache_read_tokens), 0), coalesce(sum(u.cache_write_tokens), 0)
  from public.ai_usage u
  where u.created_at >= p_from and u.created_at < p_to
  group by 1, 2, 3
  order by 1 desc, 2, 3;
$$;

revoke all on function public.ai_usage_daily(timestamptz, timestamptz) from public, anon, authenticated;
