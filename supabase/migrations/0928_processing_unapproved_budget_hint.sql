-- 0928 · PROCESSING DELIVERY — SHOW AN UNAPPROVED BUDGET'S RATE INSTEAD OF "NO BUDGET" (user 2026-11-20).
--
-- Screenshot 4286: "every order has a budget, why is it still showing No Budget". 12 REs (e.g. HO/RE/26-27/0037,
-- budget 30) carry a budget that is still DRAFT (or was REJECTED) — the rates are typed, the MD has not approved
-- them. process_budget_rate / dyeing_budget_rate read APPROVED budgets only, and that stays: the MD check is
-- against what the MD approved. The user chose (asked): SHOW the unapproved rate, labelled by its status, and
-- STILL send the delivery to the MD — the line counts as having no approved budget exactly as before.
--
-- processing_budget_hint(re, process, item, sub, colour) → {rate, status, code} from the RE's LATEST non-approved
-- budget, by the same line-matching rules as the two approved readers (a dyeing process matches on the dyeing
-- lines and the colour basis; any other on its process); null when nothing matches or the rates disagree.
-- Read-only, SECURITY DEFINER like its two siblings (budget lines are not readable by a stores user).

create or replace function public.processing_budget_hint(
  p_sales_order_id uuid,
  p_process_id uuid,
  p_item_id uuid default null,
  p_sub uuid default null,
  p_color_name text default null
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with dye as (select coalesce((select p.is_dyeing from public.processes p where p.id = p_process_id), false) as is_dye),
  latest as (
    select b.id, b.status, b.code
      from public.garment_order_amendments goa
      join public.order_budget_orders bo on bo.garment_order_id = goa.id
      join public.order_budgets b on b.id = bo.budget_id and b.status <> 'approved' and b.status <> 'cancelled'
     where goa.sales_order_id = p_sales_order_id
     order by b.updated_at desc nulls last, b.created_at desc
     limit 1
  ),
  cand as (
    select bl.rate, bl.sub_category_id
      from latest
      join public.order_budget_lines bl on bl.budget_id = latest.id
                                      and bl.source = 'fabric_process'
                                      and (p_item_id is null or bl.item_id = p_item_id)
                                      and bl.rate is not null
                                      and coalesce(bl.rate_type, 'per_unit') = 'per_unit'
      join public.processes p on p.id = bl.process_id
      join public.garment_order_amendments goa on goa.id = bl.garment_order_id and goa.sales_order_id = p_sales_order_id
     where case when (select is_dye from dye)
                then p.is_dyeing and (coalesce(bl.basis, '') <> 'color'
                                      or upper(btrim(coalesce(bl.combo, ''))) = upper(btrim(coalesce(p_color_name, ''))))
                else bl.process_id = p_process_id end
  ),
  pick as (
    select * from cand
     where sub_category_id is not distinct from p_sub
        or (p_sub is not null and sub_category_id is null
            and not exists (select 1 from cand c2 where c2.sub_category_id = p_sub))
        or (p_sub is null and not exists (select 1 from cand c3 where c3.sub_category_id is null))
  )
  select jsonb_build_object('rate', max(pick.rate), 'status', (select status from latest), 'code', (select code from latest))
    from pick
  having count(distinct pick.rate) = 1
$function$;
revoke all on function public.processing_budget_hint(uuid, uuid, uuid, uuid, text) from public, anon;
grant execute on function public.processing_budget_hint(uuid, uuid, uuid, uuid, text) to authenticated;
