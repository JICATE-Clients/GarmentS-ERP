-- 0863 · DYEING & FINISHING OVER BUDGET → THE MD (user 2026-11-17: "extend the MD Over-Budget
-- Approval workflow to Dyeing and Finishing process orders"; spec §1 / §3, plan
-- doc/process/rate-confirmation-plan.md — the open item Phase 4 left).
--
-- The Knitting Order's gate (0845, Net Rate vs budget 0857, the MD's sheet 0858) now covers the other
-- process orders — dyeing, printing, washing, finishing, embroidery, other — with the SAME shape:
--
--   process_rate_lines(order)   per line: what it is, qty, basic, NET (basic × (1 + the order's GST %)),
--                               the RE's approved budget rate, over_budget
--     · a DYEING line's budget  — `dyeing_budget_rate`: the RE's approved budget dyeing rate for that
--                                 colour (a colour-basis line whose combo is the colour, or a line not
--                                 on colour basis); ONE distinct per-unit rate, else none;
--     · a FINISHING line's      — `process_budget_rate` (0862) for the line's process and item.
--   process_rate_needs_approval  — an order FOR AN RE with a line above its budget, or with no budget
--                                  rate at all (nothing goes out unpriced, the KO's rule). An order for
--                                  NO RE is general work and is not checked (the amendment lock's rule,
--                                  `refuseReopenedBudget`).
--   process_rate_gate (trigger)  — refuses draft → issued while it needs approval and is not approved.
--   process_rate_request / _undo — the app's Issue marks the order pending and starts a `process_rate`
--                                  run; _apply_decision writes the MD's answer; approval_apply_terminal
--                                  gains the branch (patched in place, 0845's idiom).
--   process_rate_approval_summary — the MD's sheet: the SAME json shape as
--                                  knitting_rate_approval_summary (0858), so one loader and one sheet
--                                  serve both. Readable by the run's approver / requester, or by who can
--                                  see the order in its unit.
--
-- Rates are BASIC on the line (`process_order_lines.rate`) and GST is the order's one `gst_rate_pct`
-- (the KO's decision: one GST on the header). A line's knitting-only twin functions are untouched.

-- ---------------------------------------------------------------------------
-- 1. Budget of a dyeing colour
-- ---------------------------------------------------------------------------
create or replace function public.dyeing_budget_rate(p_sales_order_id uuid, p_color_name text, p_item_id uuid default null)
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
                                    and (p_item_id is null or bl.item_id = p_item_id)
                                    and bl.rate is not null
                                    and coalesce(bl.rate_type, 'per_unit') = 'per_unit'
                                    and (coalesce(bl.basis, '') <> 'color'
                                         or upper(btrim(coalesce(bl.combo, ''))) = upper(btrim(coalesce(p_color_name, ''))))
    join public.processes p on p.id = bl.process_id and p.is_dyeing
   where goa.sales_order_id = p_sales_order_id
  having count(distinct bl.rate) = 1
$function$;
revoke all on function public.dyeing_budget_rate(uuid, text, uuid) from public, anon;
grant execute on function public.dyeing_budget_rate(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The lines vs budget, and the one question the gate asks
-- ---------------------------------------------------------------------------
create or replace function public.process_rate_lines(p_order_id uuid)
returns table(line_id uuid, label text, detail text, sales_order_id uuid, qty numeric, basic_rate numeric, net_rate numeric, budget_rate numeric, over_budget boolean)
language sql
stable
security definer
set search_path = ''
as $function$
  select l.id,
         coalesce(nullif(btrim(l.description), ''), i.name, 'Line'),
         case when po.process_type = 'dyeing'
              then concat_ws(' · ', l.color_name,
                     case l.shade_group when 'white_bleach' then 'White / Bleach' when 'light_pastels' then 'Light / Pastels'
                       when 'medium_brights' then 'Medium / Brights' when 'dark_extra_dark' then 'Dark / Extra Dark'
                       when 'special_melange' then 'Special / Melange' end)
              else pr.name end,
         po.sales_order_id,
         l.sent_qty,
         coalesce(l.rate, 0),
         round(coalesce(l.rate, 0) * (1 + coalesce(po.gst_rate_pct, 0) / 100), 4),
         br.rate,
         (br.rate is null or round(coalesce(l.rate, 0) * (1 + coalesce(po.gst_rate_pct, 0) / 100), 4) > br.rate + 0.00001)
    from public.process_order_lines l
    join public.process_orders po on po.id = l.process_order_id
    left join public.items i on i.id = l.item_id
    left join public.processes pr on pr.id = l.process_id
    cross join lateral (
      select case when po.sales_order_id is null then null
                  when po.process_type = 'dyeing' then public.dyeing_budget_rate(po.sales_order_id, l.color_name, l.item_id)
                  when l.process_id is not null then public.process_budget_rate(po.sales_order_id, l.process_id, l.item_id)
             end as rate
    ) br
   where l.process_order_id = p_order_id
   order by l.sort_order
$function$;
revoke all on function public.process_rate_lines(uuid) from public, anon, authenticated;

create or replace function public.process_rate_needs_approval(p_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.process_orders po
     where po.id = p_order_id
       and po.process_type in ('dyeing', 'printing', 'washing', 'finishing', 'embroidery', 'other')
       and po.sales_order_id is not null
       and exists (select 1 from public.process_rate_lines(p_order_id) x where x.over_budget))
$function$;
revoke all on function public.process_rate_needs_approval(uuid) from public, anon;
grant execute on function public.process_rate_needs_approval(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. The gate — a process order leaves draft only in budget or approved
-- ---------------------------------------------------------------------------
create or replace function public.process_rate_gate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.process_type not in ('dyeing', 'printing', 'washing', 'finishing', 'embroidery', 'other')
     or old.status <> 'draft' or new.status in ('draft', 'cancelled') then
    return new;
  end if;
  if coalesce(new.rate_approval, '') = 'approved' then
    return new;
  end if;
  if new.rate_approval = 'pending' then
    raise exception 'Process order % is waiting for the MD to approve its rates', coalesce(new.code, '') using errcode = 'P0001';
  end if;
  if public.process_rate_needs_approval(new.id) then
    raise exception 'Process order %: a Net Rate is above the RE''s approved budget (or it has no budget rate) — send it to the MD first', coalesce(new.code, '')
      using errcode = 'P0001';
  end if;
  return new;
end;
$function$;
revoke all on function public.process_rate_gate() from public, anon, authenticated;
drop trigger if exists trg_proc_rate_gate on public.process_orders;
create trigger trg_proc_rate_gate
  before update of status on public.process_orders
  for each row execute function public.process_rate_gate();

-- ---------------------------------------------------------------------------
-- 4. Ask the MD, and the MD's answer
-- ---------------------------------------------------------------------------
create or replace function public.process_rate_request(p_order_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  o record;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to issue a process order' using errcode = '42501';
  end if;
  select * into o from public.process_orders where id = p_order_id for update;
  if o.id is null or o.process_type = 'knitting' then
    raise exception 'Process order not found' using errcode = 'P0002';
  end if;
  if o.status <> 'draft' then
    return false;
  end if;
  if o.rate_approval in ('pending', 'approved') then
    return o.rate_approval = 'pending';
  end if;
  if not public.process_rate_needs_approval(p_order_id) then
    return false;
  end if;
  update public.process_orders set rate_approval = 'pending', rate_approval_note = null where id = p_order_id;
  return true;
end;
$function$;
revoke all on function public.process_rate_request(uuid) from public, anon;
grant execute on function public.process_rate_request(uuid) to authenticated;

create or replace function public.process_rate_request_undo(p_order_id uuid)
returns void
language sql
security definer
set search_path = ''
as $function$
  update public.process_orders set rate_approval = null
   where id = p_order_id and process_type <> 'knitting' and rate_approval = 'pending'
     and public.has_permission('stores', 'edit');
$function$;
revoke all on function public.process_rate_request_undo(uuid) from public, anon;
grant execute on function public.process_rate_request_undo(uuid) to authenticated;

create or replace function public.process_rate_apply_decision(p_id uuid, p_run_status text, p_actor uuid, p_remark text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_run_status = 'completed' then
    update public.process_orders set rate_approval = 'approved', rate_approval_note = p_remark
     where id = p_id and process_type <> 'knitting' and rate_approval = 'pending';
  elsif p_run_status = 'rejected' then
    update public.process_orders set rate_approval = 'rejected', rate_approval_note = p_remark
     where id = p_id and process_type <> 'knitting' and rate_approval = 'pending';
  elsif p_run_status = 'cancelled' then
    update public.process_orders set rate_approval = null, rate_approval_note = p_remark
     where id = p_id and process_type <> 'knitting' and rate_approval = 'pending';
  end if;
end;
$function$;
revoke all on function public.process_rate_apply_decision(uuid, text, uuid, text) from public, anon, authenticated;

do $$
declare
  v_def    text := pg_get_functiondef('public.approval_apply_terminal()'::regprocedure);
  v_anchor text := E'    raise exception\n        ''approval_apply_terminal: no terminal callback';
  v_branch text := E'    if new.workflow_key = ''process_rate'' then\n'
                || E'        perform public.process_rate_apply_decision(new.subject_id, new.status, new.final_actor_id, v_remark);\n'
                || E'        return new;\n'
                || E'    end if;\n\n';
begin
  if position('process_rate_apply_decision' in v_def) > 0 then
    return;
  end if;
  if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then
    raise exception '0863: approval_apply_terminal final refusal not found exactly once — add the branch by hand';
  end if;
  execute replace(v_def, v_anchor, v_branch || v_anchor);
end $$;

-- ---------------------------------------------------------------------------
-- 5. The MD's sheet — 0858's json shape
-- ---------------------------------------------------------------------------
create or replace function public.process_rate_approval_summary(p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  o     record;
  v_ok  boolean;
  v_out jsonb;
begin
  select po.id, po.code, po.location_id, po.status, po.process_type, po.rate_approval, po.rate_approval_note, po.gst_rate_pct,
         po.sales_order_id, so.order_number as re_no, mv.name as vendor_name
    into o
    from public.process_orders po
    left join public.master_vendors mv on mv.id = po.vendor_id
    left join public.sales_orders so on so.id = po.sales_order_id
   where po.id = p_order_id and po.process_type <> 'knitting';
  if o.id is null then
    return null;
  end if;
  v_ok := (public.has_permission('stores', 'view') and (o.location_id is null or public.is_current_location(o.location_id)))
       or exists (
            select 1 from public.approval_runs r
             where r.workflow_key = 'process_rate' and r.subject_id = o.id
               and (r.requested_by = auth.uid()
                    or (r.status = 'in_progress' and coalesce((public.approval_can_act(r.id, auth.uid())->>'can_act')::boolean, false))));
  if not v_ok then
    return null;
  end if;
  select jsonb_build_object(
    'order_id', o.id,
    'code', o.code,
    'vendor_name', o.vendor_name,
    'process_type', o.process_type,
    'status', o.status,
    'rate_approval', o.rate_approval,
    'rate_approval_note', o.rate_approval_note,
    'gst_rate_pct', coalesce(o.gst_rate_pct, 0),
    'lines', coalesce(jsonb_agg(jsonb_build_object(
        'fabric_name', x.label,
        'category_name', x.detail,
        'gsm', null,
        'sales_order_id', o.sales_order_id,
        're_no', o.re_no,
        'programmed_kg', x.qty,
        'basic_rate', x.basic_rate,
        'net_rate', x.net_rate,
        'budget_rate', x.budget_rate)), '[]'::jsonb))
    into v_out
    from public.process_rate_lines(o.id) x;
  return v_out;
end;
$function$;
revoke all on function public.process_rate_approval_summary(uuid) from public, anon;
grant execute on function public.process_rate_approval_summary(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The flow — the MD (Purchase Order default's steps), as knitting_rate (0845)
-- ---------------------------------------------------------------------------
insert into public.approval_flows (workflow_key, flow_name, description, criteria, steps, priority, is_active)
select 'process_rate',
       'Process Rate — default',
       'Catch-all. A dyeing or finishing process order for an RE whose Net Rate is above the RE''s approved budget rate, or has no budget rate. Approve lets it be issued.',
       '{}'::jsonb, f.steps, 900, true
  from public.approval_flows f
 where f.workflow_key = 'purchase_order' and f.flow_name = 'Purchase Order — default'
   and not exists (select 1 from public.approval_flows x where x.workflow_key = 'process_rate');

do $$
begin
  if position('process_rate_apply_decision' in pg_get_functiondef('public.approval_apply_terminal()'::regprocedure)) = 0 then
    raise exception '0863: approval_apply_terminal was not patched';
  end if;
  if not exists (select 1 from public.approval_flows where workflow_key = 'process_rate') then
    raise exception '0863: the process_rate flow was not seeded';
  end if;
end $$;
