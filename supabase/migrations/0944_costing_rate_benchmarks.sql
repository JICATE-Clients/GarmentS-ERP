-- 0944 — WHAT THIS COMPANY USUALLY PAYS (doc/sample/ai-costing-implementation-plan.md,
-- Part C; user 2026-11-27 "okay go ahead").
--
-- One read for the sample costing's rate alerts: for each fabric, trim or garment
-- process asked about, the spread of the rates past sample costings used —
-- median, lowest, highest, the latest and how many costings it rests on. The
-- screen says "usual ₹ 480 – 560 (12 costings, last ₹ 529)" under a rate that is
-- more than 25 % away from the median of 3 or more; it never blocks anything.
--
-- WHICH COSTINGS: sample costings saved in the last 12 months — not drafts, and
-- not a revision another one superseded (its successor speaks for the sheet, so a
-- sheet revised five times is not counted five times). `p_exclude` leaves out the
-- costing on screen, so a rate is never benchmarked against itself.
--
-- WHAT "RATE" MEANS, per kind, matching what the screen's boxes hold:
--   fabric   ₹ / kg — the typed direct rate; for a built-up fabric the same sum the
--            screen makes: yarn (the mix's weighted rate when there is one) +
--            knitting + dyeing + finishing + fabric processes, then the loss %.
--   trim     ₹ per unit — the direct rate, else pack price ÷ pack size.
--   process  ₹ per piece — a garment process line's rate (an embellishment's
--            process, or a CMT operation's own master).
--
-- SECURITY INVOKER, deliberately: `cost_sheets` carries no unit, and this reads
-- through the caller's own RLS — it can only ever summarise rates the caller may
-- already open. Revoked from public AND anon in one statement (AGENTS.md
-- "Function grants": a new function is born anon-callable twice over).

create or replace function public.costing_rate_benchmarks(
  p_kind text,
  p_ids uuid[],
  p_exclude uuid default null
)
returns table (ref_id uuid, n integer, median numeric, lo numeric, hi numeric, last_rate numeric, last_code text)
language sql
stable
security invoker
set search_path = public
as $$
  with sheets as (
    select c.id, c.code, coalesce(c.costing_date, c.created_at::date) as on_date, c.created_at
    from public.cost_sheets c
    where c.costing_type = 'sample'
      and not coalesce(c.is_draft, false)
      and coalesce(c.status, '') <> 'superseded'
      and coalesce(c.costing_date, c.created_at::date) >= current_date - 365
      and (p_exclude is null or c.id <> p_exclude)
  ),
  fabric_rates as (
    select f.fabric_id as ref, s.code, s.on_date, s.created_at,
      case
        when f.is_direct then f.direct_rate
        else (
          coalesce(
            (select sum(y.rate * y.mix_pct / 100) from public.sample_costing_fabric_yarns y
              where y.fabric_line_id = f.id and coalesce(y.mix_pct, 0) > 0),
            f.yarn_rate, 0)
          + coalesce(f.knitting_rate, 0) + coalesce(f.dyeing_rate, 0) + coalesce(f.finishing_rate, 0)
          + coalesce((select sum(p.rate) from public.sample_costing_fabric_processes p where p.fabric_line_id = f.id), 0)
        ) * (1 + coalesce(f.process_loss_pct, 0) / 100)
      end as rate
    from public.sample_costing_fabrics f
    join sheets s on s.id = f.cost_sheet_id
    where p_kind = 'fabric' and f.fabric_id = any (p_ids)
  ),
  trim_rates as (
    select t.item_id as ref, s.code, s.on_date, s.created_at,
      case when t.is_direct then t.rate else t.pack_price / nullif(greatest(coalesce(t.pack_size, 1), 1), 0) end as rate
    from public.sample_costing_trims t
    join sheets s on s.id = t.cost_sheet_id
    where p_kind = 'trim' and t.item_id = any (p_ids)
  ),
  process_rates as (
    select coalesce(pp.process_id, pp.cmt_process_id) as ref, s.code, s.on_date, s.created_at, pp.rate
    from public.sample_costing_piece_processes pp
    join public.sample_costing_pieces pc on pc.id = pp.piece_id
    join sheets s on s.id = pc.cost_sheet_id
    where p_kind = 'process' and coalesce(pp.process_id, pp.cmt_process_id) = any (p_ids)
  ),
  rates as (
    select * from fabric_rates union all select * from trim_rates union all select * from process_rates
  ),
  usable as (
    select * from rates where rate is not null and rate > 0
  )
  select
    u.ref as ref_id,
    count(*)::integer as n,
    round((percentile_cont(0.5) within group (order by u.rate))::numeric, 2) as median,
    round(min(u.rate), 2) as lo,
    round(max(u.rate), 2) as hi,
    round((array_agg(u.rate order by u.on_date desc, u.created_at desc))[1], 2) as last_rate,
    (array_agg(u.code order by u.on_date desc, u.created_at desc))[1] as last_code
  from usable u
  group by u.ref;
$$;

revoke all on function public.costing_rate_benchmarks(text, uuid[], uuid) from public, anon;
grant execute on function public.costing_rate_benchmarks(text, uuid[], uuid) to authenticated;

comment on function public.costing_rate_benchmarks(text, uuid[], uuid) is
  'Sample costing rate alerts (0944): median / low / high / latest past rate per fabric, trim or process over the last 12 months of saved sample costings. Security invoker.';
