-- 0862 · PROCESS-WISE RATES ON FINISHING ORDERS (spec "Rate Confirmation & Over-Budget Approval System"
-- Phase 4 / §6, user 2026-11-17; plan doc/process/rate-confirmation-plan.md).
--
-- Compacting, stentering, printing, washing … are priced as a FLAT rate per operation, whatever the
-- fabric or colour (0859 `process_rate_confirmation_lines.process_id`, mode 'process'). A finishing
-- process order line now names its operation, so:
--
--   line's process → the processor's confirmed rate for it in force today
--   (process_confirmed_rates) → the line's Rate;
--   line's process + the order's RE (+ the line's item) → the RE's approved budget rate for that
--   process (process_budget_rate) → shown beside it, red when the Net Rate is above it.
--
-- The budget figure is SHOWN, not enforced: a finishing process order has no approval workflow yet
-- (the KO's `knitting_rate` gate, 0845, is knitting-only). Gating these is a separate step.
--
-- process_budget_rate mirrors knitting_budget_rate (0845): the RE's latest-approved budget's
-- `fabric_process` lines for that process, per unit; ONE distinct rate or null — a budget that
-- prices the same process at two rates (colour basis, two fabrics) has no single figure to compare,
-- and null reads "no budget rate", never a guess. Narrowed to the line's item when it names one.

alter table public.process_order_lines
  add column if not exists process_id uuid references public.processes(id);
comment on column public.process_order_lines.process_id is
  'Finishing: the operation this line is (compacting, stentering …) — finds the processor''s Process-wise rate (0862).';

create or replace function public.process_confirmed_rates(p_vendor_id uuid, p_on date default current_date)
returns table(process_id uuid, sales_order_id uuid, basic_rate numeric, gst_rate_pct numeric, code text, confirmed_on date)
language sql
stable
security invoker
set search_path = ''
as $function$
  select distinct on (l.process_id, c.sales_order_id)
         l.process_id, c.sales_order_id, l.basic_rate, l.gst_rate_pct, c.code, c.confirmed_on
    from public.process_rate_confirmations c
    join public.process_rate_confirmation_lines l on l.confirmation_id = c.id
   where c.vendor_id = p_vendor_id
     and c.pricing_mode = 'process'
     and l.process_id is not null
     and c.confirmed_on <= p_on
     and (c.validity = 'until_further_notice'
          or c.validity = 'this_order'
          or (c.validity = 'until_date' and c.valid_until >= p_on))
   order by l.process_id, c.sales_order_id, c.confirmed_on desc, c.created_at desc
$function$;
revoke all on function public.process_confirmed_rates(uuid, date) from public, anon;
grant execute on function public.process_confirmed_rates(uuid, date) to authenticated;
comment on function public.process_confirmed_rates(uuid, date) is
  'Rate Confirmation (0862): a processor''s Process-wise rates in force on a day — latest confirmed and still valid; a this-order row carries its RE.';

create or replace function public.process_budget_rate(p_sales_order_id uuid, p_process_id uuid, p_item_id uuid default null)
returns numeric
language sql
stable
security definer
set search_path = ''
as $function$
  select max(bl.rate)
    from public.garment_order_amendments goa
    join public.order_budget_orders bo on bo.garment_order_id = goa.id
    join public.order_budgets b on b.id = bo.budget_id and b.status = 'approved'
    join public.order_budget_lines bl on bl.budget_id = b.id
                                    and bl.garment_order_id = goa.id
                                    and bl.source = 'fabric_process'
                                    and bl.process_id = p_process_id
                                    and (p_item_id is null or bl.item_id = p_item_id)
                                    and bl.rate is not null
                                    and coalesce(bl.rate_type, 'per_unit') = 'per_unit'
   where goa.sales_order_id = p_sales_order_id
  having count(distinct bl.rate) = 1
$function$;
revoke all on function public.process_budget_rate(uuid, uuid, uuid) from public, anon;
grant execute on function public.process_budget_rate(uuid, uuid, uuid) to authenticated;
comment on function public.process_budget_rate(uuid, uuid, uuid) is
  'The RE''s approved budget rate for one fabric process (0862) — one distinct per-unit rate, else null. The finishing line shows it; nothing enforces it yet.';
