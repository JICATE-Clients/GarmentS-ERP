-- 0865 · PROCESSING DELIVERY — LINES CARRY THEIR OWN RE (spec "Dyeing & Processing Delivery" §2.2 / §7,
-- user 2026-11-17; plan doc/process/processing-delivery-plan.md Phase 2).
--
-- A Processing Delivery may take fabric for SEVERAL REs to one processor on one DC (spec §7.1 "RE
-- Number (Multi)") — as a Knitting Order does since 0836. A process order's header holds ONE RE, so
-- each line now names its own:
--   process_order_lines.sales_order_id  — the RE this fabric is processed for (header RE when null)
--   process_order_lines.program_kg       — the plan's weight for this process (Fabric BOM requirement)
--   process_order_lines.target_gsm / target_dia — the finished spec the processor works to
--
-- And everything that asked the ORDER for its RE now asks the LINE first:
--   * knit_line_owner      — the DC dispatch's stock owner per line (0836) — re-created from its live
--                            body (2026-11-17) with the line-RE branch added before the order fallback;
--   * stock_owner_for      — a processing RECEIPT's owner: its DC line's order line's RE —
--                            re-created from its live body with that one branch;
--   * process_rate_lines / _needs_approval / _approval_summary (0863) — each line's budget is ITS RE's.

alter table public.process_order_lines
  add column if not exists sales_order_id uuid references public.sales_orders(id),
  add column if not exists program_kg numeric(14,3),
  add column if not exists target_gsm numeric(8,2),
  add column if not exists target_dia text;
comment on column public.process_order_lines.sales_order_id is 'Processing Delivery: the RE this line is processed for (0865); null = the order''s RE.';
comment on column public.process_order_lines.program_kg is 'Processing Delivery: the Fabric BOM''s planned weight for this process (0865).';

-- ---------------------------------------------------------------------------
-- Stock owner of a DC line — live body + the line's own RE
-- ---------------------------------------------------------------------------
create or replace function public.knit_line_owner(p_line uuid)
returns table(garment_order_id uuid, iwo_id uuid)
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_so uuid;
  v_po uuid;
begin
  select pol.process_order_id, pol.sales_order_id into v_po, v_so from public.process_order_lines pol where pol.id = p_line;
  -- 0865: a processing line names its own RE.
  if v_so is not null then
    return query select public.knit_owner_of_re(v_so), null::uuid;
    return;
  end if;
  select pf.sales_order_id into v_so
    from public.process_order_knit_yarns py
    join public.process_order_knit_fabrics pf on pf.id = py.knit_fabric_id
   where py.process_order_line_id = p_line
   limit 1;
  if v_so is not null then
    return query select public.knit_owner_of_re(v_so), null::uuid;
    return;
  end if;
  return query select x.garment_order_id, x.iwo_id from public.stock_owner_for('process_order', v_po, null) x;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Stock owner of any document — live body + a processing receipt's line RE
-- ---------------------------------------------------------------------------
create or replace function public.stock_owner_for(p_ref_type text, p_ref_id uuid, p_item_id uuid)
returns table(garment_order_id uuid, iwo_id uuid)
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_re  uuid;
  v_iwo uuid;
  v_grn uuid;
  v_po  uuid;
  v_so  uuid;
begin
  if p_ref_id is null then
    return;
  end if;

  if p_ref_type = 'grn' then
    v_grn := p_ref_id;
  elsif p_ref_type in ('vendor_return', 'vendor_return_replacement') then
    select vr.grn_id into v_grn from public.vendor_returns vr where vr.id = p_ref_id;
  elsif p_ref_type = 'opening_stock' then
    select os.garment_order_id, os.iwo_id into v_re, v_iwo from public.opening_stocks os where os.id = p_ref_id;
  elsif p_ref_type = 'delivery_challan' then
    select dc.process_order_id, dc.source_grn_id into v_po, v_grn from public.delivery_challans dc where dc.id = p_ref_id;
  elsif p_ref_type = 'dc_receipt' then
    select r.process_order_id into v_po from public.dc_receipts r where r.id = p_ref_id;
    -- 0865: the order line behind the DC line names its own RE (a multi-RE processing delivery).
    -- Read through the receipt's DC — 0787 writes the stock row BEFORE its dc_receipt_lines row.
    select pol.sales_order_id into v_so
      from public.dc_receipts r
      join public.dc_line_items dl on dl.delivery_challan_id = r.delivery_challan_id
      join public.process_order_lines pol on pol.id = dl.process_order_line_id
     where r.id = p_ref_id and pol.sales_order_id is not null
       and (p_item_id is null or dl.item_id = p_item_id or pol.output_item_id = p_item_id)
     order by dl.sort_order
     limit 1;
    if v_so is not null then
      select goa.id into v_re from public.garment_order_amendments goa
       where goa.sales_order_id = v_so order by goa.created_at, goa.id limit 1;
    end if;
  elsif p_ref_type = 'process_order' then
    v_po := p_ref_id;
  end if;

  if v_re is null and v_iwo is null and v_po is not null then
    select po.iwo_id,
           case when po.iwo_id is null then
             (select goa.id from public.garment_order_amendments goa
               where goa.sales_order_id = po.sales_order_id
               order by goa.created_at, goa.id limit 1)
           end
      into v_iwo, v_re
      from public.process_orders po where po.id = v_po;
  end if;

  if v_re is null and v_iwo is null and v_grn is not null then
    select pl.garment_order_id, pl.iwo_id into v_re, v_iwo
      from public.grn_line_items gl
      join public.po_line_items pl on pl.id = gl.po_line_item_id
     where gl.grn_id = v_grn
       and coalesce(gl.item_id, pl.item_id) = p_item_id
       and (pl.garment_order_id is not null or pl.iwo_id is not null)
     order by gl.sort_order
     limit 1;
  end if;

  if v_iwo is not null then
    v_re := null;
  end if;

  garment_order_id := v_re;
  iwo_id := v_iwo;
  return next;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 0863's budget check, per line's own RE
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
              else coalesce(pr.name, ph.name) end,
         coalesce(l.sales_order_id, po.sales_order_id),
         l.sent_qty,
         coalesce(l.rate, 0),
         round(coalesce(l.rate, 0) * (1 + coalesce(po.gst_rate_pct, 0) / 100), 4),
         br.rate,
         (br.rate is null or round(coalesce(l.rate, 0) * (1 + coalesce(po.gst_rate_pct, 0) / 100), 4) > br.rate + 0.00001)
    from public.process_order_lines l
    join public.process_orders po on po.id = l.process_order_id
    left join public.items i on i.id = l.item_id
    left join public.processes pr on pr.id = l.process_id
    left join public.processes ph on ph.id = po.process_id
    cross join lateral (
      select case when coalesce(l.sales_order_id, po.sales_order_id) is null then null
                  when po.process_type = 'dyeing'
                    then public.dyeing_budget_rate(coalesce(l.sales_order_id, po.sales_order_id), l.color_name, l.item_id)
                  when coalesce(l.process_id, po.process_id) is not null
                    then public.process_budget_rate(coalesce(l.sales_order_id, po.sales_order_id), coalesce(l.process_id, po.process_id), l.item_id)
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
       and exists (select 1 from public.process_rate_lines(p_order_id) x where x.sales_order_id is not null and x.over_budget))
$function$;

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
         mv.name as vendor_name
    into o
    from public.process_orders po
    left join public.master_vendors mv on mv.id = po.vendor_id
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
        'sales_order_id', x.sales_order_id,
        're_no', so.order_number,
        'programmed_kg', x.qty,
        'basic_rate', x.basic_rate,
        'net_rate', x.net_rate,
        'budget_rate', x.budget_rate)), '[]'::jsonb))
    into v_out
    from public.process_rate_lines(o.id) x
    left join public.sales_orders so on so.id = x.sales_order_id;
  return v_out;
end;
$function$;
