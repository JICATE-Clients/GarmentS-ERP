-- 0917 · KNITTING ORDER CLOSE — the Admin's process loss / gain limit (client 2026-11-20).
--
-- "Order closure permissions must be controlled by an Admin-configured process loss/gain
--  percentage rule. Within the limit (e.g. up to 3 %) the order closes; past it, closure is
--  blocked and needs Admin authorization."
--
-- WHAT CHANGES
--   * app_rules.max_allowed_loss_pct (default 3, 0 ≤ x < 100) — set on Administration ▸ System ▸
--     Master Rules beside the 0881 gain cap, read through knit_max_loss_pct(). The client named
--     it `admin_rules.max_allowed_loss_pct`; the table has been `app_rules` since 0881.
--   * knitting_order_variance(order) — the process loss / gain the close is judged on, the same
--     sum the Fabric Receipt screens show (knitting-receipt-panel.tsx `live`):
--         sent     = yarn on dispatched Yarn DCs of the order, less yarn moved on (kind 'transferred')
--         fabric   = fabric received, QC-failed lines excluded (0882), counted at OUR yarn's share
--                    when part of a fabric's yarn is the knitter's own (By Vendor, 0857)
--         returned = yarn returned from the knitter
--         left     = sent − fabric − returned          (negative = GAIN)
--         pct      = left ÷ sent × 100                  (null when nothing was sent)
--   * knitting_order_close — re-created from its LIVE body (pg_get_functiondef, 2026-11-20; last
--     defined there by the 0882-era body: draft-DC check, pending-QC check, reason check, direct
--     close). The ONLY addition is the gate before the write-off:
--         |pct| > limit  and the caller is not an Admin  →  refused, nothing written.
--     An Admin's close over the limit is still direct, and close_remark records that it was one.
--
-- EVERY CLOSE PATH GOES THROUGH HERE. knitting_grn_post (the multi-order GRN's Close &
-- Completion) calls knitting_order_close per order after posting, so a refusal there rolls the
-- whole GRN back — "a close that fails saves nothing", as the screen already promises.
-- knitting_close_write_off and knitting_close_apply_decision are NOT client-callable (their ACL
-- is postgres + service_role only); the latter only serves orders an MD approved under the
-- pre-0837 flow, which is an authorisation of its own, and is left as it is.
--
-- THE LIMIT. limit = least(admin rule, the order's own Allowed Loss %) — the Admin's rule is the
-- CEILING; an order may set a tighter Allowed Loss % but never a looser one. The same limit is
-- applied to loss and to gain (|pct|), as the client worded it: "loss or gain within the limit".
--
-- WHO IS AN ADMIN. has_permission('system_admin', 'edit') — the same right that edits the rule
-- (app_rules_edit policy, 0881) and that every Super Admin holds (has_permission short-circuits
-- is_super_admin). The screen asks can("system_admin", "edit") — one fact, two readers.
--
-- TS twin: lib/production/knit-close-gate.ts (`knitCloseLimit`, `closeGate`). Edit both together.

alter table public.app_rules
  add column if not exists max_allowed_loss_pct numeric(5, 2) not null default 3;
alter table public.app_rules drop constraint if exists app_rules_max_allowed_loss_pct_check;
alter table public.app_rules
  add constraint app_rules_max_allowed_loss_pct_check check (max_allowed_loss_pct >= 0 and max_allowed_loss_pct < 100);
comment on column public.app_rules.max_allowed_loss_pct is
  'Knitting Order close: the most process loss or gain % (|yarn sent − fabric − returned| ÷ sent) a Stores user may close at; beyond it only an Admin (system_admin:edit). 0917.';

create or replace function public.knit_max_loss_pct()
returns numeric
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce((select max_allowed_loss_pct from public.app_rules where id), 3::numeric);
$$;
revoke all on function public.knit_max_loss_pct() from public, anon;
grant execute on function public.knit_max_loss_pct() to authenticated;

-- The limit one order is closed against: the Admin rule, or the order's own tighter Allowed Loss %.
create or replace function public.knit_close_limit_pct(p_allowed numeric)
returns numeric
language sql
stable
security definer
set search_path to 'public'
as $$
  select case when p_allowed is null then public.knit_max_loss_pct()
              else least(p_allowed, public.knit_max_loss_pct()) end;
$$;
revoke all on function public.knit_close_limit_pct(numeric) from public, anon;
grant execute on function public.knit_close_limit_pct(numeric) to authenticated;

create or replace function public.knitting_order_variance(p_order_id uuid)
returns table (sent_kg numeric, fabric_kg numeric, returned_kg numeric, left_kg numeric, variance_pct numeric)
language sql
stable
security definer
set search_path to 'public'
as $$
  with sent as (
    select coalesce(sum(x.sent_qty), 0) as kg
      from public.dc_line_items x
      join public.delivery_challans d on d.id = x.delivery_challan_id
     where x.process_order_line_id in (select id from public.process_order_lines where process_order_id = p_order_id)
       and d.status in ('issued', 'dispatched', 'partially_returned', 'received', 'closed')
  ), moves as (
    select coalesce(sum(qty_kg) filter (where kind = 'transferred'), 0) as moved,
           coalesce(sum(qty_kg) filter (where kind = 'returned'), 0) as returned
      from public.knitting_receipt_yarns where process_order_id = p_order_id
  ), share as (
    -- 0857: only OUR yarn's blend share of a fabric is set against the yarn we sent.
    select kf.id,
           case when bool_or(y.by_vendor) then coalesce(sum(y.blend_pct) filter (where not y.by_vendor), 0) / 100.0 else 1 end as s
      from public.process_order_knit_fabrics kf
      left join public.process_order_knit_yarns y on y.knit_fabric_id = kf.id
     where kf.process_order_id = p_order_id
     group by kf.id
  ), fab as (
    select coalesce(sum(f.net_kg * coalesce(sh.s, 1)), 0) as kg
      from public.knitting_receipt_fabrics f
      join public.knitting_receipts r on r.id = f.receipt_id
      left join share sh on sh.id = f.knit_fabric_id
     where r.process_order_id = p_order_id
       and f.qc_status is distinct from 'failed'
  )
  select round(sent.kg - moves.moved, 3),
         round(fab.kg, 3),
         round(moves.returned, 3),
         round(sent.kg - moves.moved - fab.kg - moves.returned, 3),
         case when sent.kg - moves.moved > 0
              then round((sent.kg - moves.moved - fab.kg - moves.returned) / (sent.kg - moves.moved) * 100, 3) end
    from sent, moves, fab;
$$;
-- Internal to knitting_order_close (SECURITY DEFINER, unit-checked there). It reads past RLS and
-- takes no unit of its own, so it is NOT granted to authenticated — no screen calls it.
revoke all on function public.knitting_order_variance(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.knitting_order_close(p_order_id uuid, p_reason text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o record;
  b record;
  v record;
  v_reason text := nullif(upper(btrim(coalesce(p_reason, ''))), '');
  v_pending numeric;
  v_limit numeric;
  v_over boolean := false;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to close a knitting order' using errcode = '42501';
  end if;
  select * into o from public.process_orders where id = p_order_id for update;
  if not found or o.process_type <> 'knitting' or not public.is_current_location(o.location_id) then
    raise exception 'Knitting order not found in your unit' using errcode = 'P0002';
  end if;
  if o.status not in ('in_process', 'partially_received') then
    raise exception 'Knitting order % is %, not open to close', coalesce(o.code, ''), o.status using errcode = 'P0001';
  end if;
  -- 0837: no MD approval any more — an order left close_pending by the old flow closes directly.
  if exists (select 1 from public.delivery_challans d join public.dc_line_items x on x.delivery_challan_id = d.id
              where x.process_order_line_id in (select id from public.process_order_lines where process_order_id = o.id) and d.status = 'draft') then
    raise exception 'A yarn DC on this order is still a draft — dispatch or delete it first' using errcode = 'P0001';
  end if;
  -- 0882: a pending line decides what the balance is (a fail puts its yarn back at the knitter).
  select sum(f.net_kg) into v_pending
    from public.knitting_receipt_fabrics f join public.knitting_receipts r on r.id = f.receipt_id
   where r.process_order_id = o.id and f.qc_status = 'pending';
  if v_pending is not null then
    raise exception 'Knitting order %: % kg of fabric is still waiting for QC — pass or fail it before closing',
      coalesce(o.code, ''), round(v_pending, 3) using errcode = 'P0001';
  end if;
  select * into b from public.knitting_order_balance(o.id);
  if b.balance_kg > 0.0005 and v_reason is null then
    raise exception '% kg is still at the knitter — say why it is written off', round(b.balance_kg, 3) using errcode = 'P0001';
  end if;

  -- 0917 (client 2026-11-20): within the Admin's loss / gain limit the close is direct; past it,
  -- only an Admin may close. Nothing to measure (no yarn sent) is never over.
  select * into v from public.knitting_order_variance(o.id);
  v_limit := public.knit_close_limit_pct(o.allowed_loss_pct);
  v_over := v.variance_pct is not null and abs(v.variance_pct) > v_limit + 0.0005;
  if v_over and not public.has_permission('system_admin', 'edit') then
    raise exception 'Knitting order %: process % % is over the % limit — only an Admin can close this order',
      coalesce(o.code, ''),
      case when v.variance_pct < 0 then 'gain' else 'loss' end,
      trim_scale(round(abs(v.variance_pct), 2))::text || '%',
      trim_scale(round(v_limit, 2))::text || '%'
      using errcode = 'P0001';
  end if;

  -- 0837 (user 2026-11-12): a close is direct — the reason above is still asked for. 0917: an
  -- Admin's close past the limit says so on the order.
  update public.process_orders
     set close_loss_pct = b.loss_pct,
         close_remark = case when v_over
                             then 'CLOSED BY ADMIN — PROCESS ' || case when v.variance_pct < 0 then 'GAIN ' else 'LOSS ' end
                                  || trim_scale(round(abs(v.variance_pct), 2))::text || '% OVER THE '
                                  || trim_scale(round(v_limit, 2))::text || '% LIMIT'
                        end
   where id = o.id;
  perform public.knitting_close_write_off(o.id, v_reason);
  return 'closed';
end;
$function$;
revoke all on function public.knitting_order_close(uuid, text) from public, anon;
grant execute on function public.knitting_order_close(uuid, text) to authenticated;
