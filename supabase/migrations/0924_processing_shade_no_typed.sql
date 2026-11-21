-- 0924 · PROCESSING DELIVERY — SHADE NO IS TYPED, NOT A MASTER PICK (user 2026-11-20).
--
-- "Shade No which is manual entry just and entry not master." 0874 made a dyeing line's Shade No a pick
-- from the Shade master (dye_shades) and took the line's shade group from it, so the Shade Group column was
-- removed (screenshot 4273). With Shade No typed, the group can no longer come from a master — so the user
-- chose (asked, 2026-11-20) to BRING BACK the Shade Group pick beside it; the group is still what fills the
-- dyer's confirmed rate. The Shades master is hidden from the menu (table and rows kept, nothing deleted).
--
-- process_order_lines.shade_no — the lab-dip number as typed, CAPITALS. shade_id stays (nullable, no longer
-- written) so nothing that once named a shade breaks; zero lines carried one on 2026-11-20.
--
-- processing_draft_replace is re-created FROM ITS LIVE BODY (0921's), with shade_id swapped for shade_no.

alter table public.process_order_lines
  add column if not exists shade_no text;
comment on column public.process_order_lines.shade_no is
  'Processing Delivery: the dyeing line''s Shade No as typed (0924) — not a master; the shade_group prices the line.';
comment on column public.process_order_lines.shade_id is
  'Superseded by shade_no (0924) — no longer written; kept so an old reference does not break.';

CREATE OR REPLACE FUNCTION public.processing_draft_replace(p_order_id uuid, p_header jsonb, p_lines jsonb, p_chain jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o     record;
  l     jsonb;
  c     jsonb;
  sr    jsonb;
  v_kg  uuid;
  v_i   integer := 0;
  v_tot numeric := 0;
  v_kind text;
  v_line uuid;
  v_chain text;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to change a processing delivery' using errcode = '42501';
  end if;
  select * into o from public.process_orders where id = p_order_id for update;
  if o.id is null or o.process_id is null or not public.is_current_location(o.location_id) then
    raise exception 'Processing delivery not found in your unit' using errcode = 'P0002';
  end if;
  if o.status <> 'draft' then
    raise exception 'Delivery % is %: only a draft can be changed', coalesce(o.code, ''), o.status using errcode = 'P0001';
  end if;
  if o.rate_approval = 'pending' then
    raise exception 'Delivery % is with the MD for its rates — it cannot be changed until then', coalesce(o.code, '') using errcode = 'P0001';
  end if;
  if exists (select 1 from public.dc_line_items x join public.process_order_lines pol on pol.id = x.process_order_line_id
              where pol.process_order_id = o.id) then
    raise exception 'A DC has been raised on % — it can no longer be changed', coalesce(o.code, 'this delivery') using errcode = 'P0001';
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then
    raise exception 'Enter a Dispatch Weight on at least one line' using errcode = 'P0001';
  end if;
  select id into v_kg from public.uoms where lower(code) = 'kg' order by is_active desc limit 1;
  v_kind := o.process_type;
  v_chain := coalesce(nullif(p_header->>'chain_type', ''), o.chain_type);

  update public.process_orders set chain_type = v_chain where id = o.id;

  delete from public.process_order_lines where process_order_id = o.id;
  delete from public.process_order_chain_steps where process_order_id = o.id;

  for l in select * from jsonb_array_elements(p_lines) loop
    insert into public.process_order_lines
      (process_order_id, item_id, description, sent_qty, received_qty, uom_id, rate, amount, sort_order, process_id,
       color_name, shade_group, shade_no, sales_order_id, program_kg, target_gsm, target_dia)
    values
      (o.id, (l->>'item_id')::uuid, upper(btrim(coalesce(l->>'description', ''))), round((l->>'dispatch_kg')::numeric, 3), 0, v_kg,
       coalesce(nullif(l->>'rate', '')::numeric, 0),
       round((l->>'dispatch_kg')::numeric * coalesce(nullif(l->>'rate', '')::numeric, 0), 2),
       v_i, o.process_id,
       case when v_kind = 'dyeing' then nullif(upper(btrim(coalesce(l->>'color_name', ''))), '') end,
       case when v_kind = 'dyeing' then nullif(l->>'shade_group', '') end,
       case when v_kind = 'dyeing' then nullif(upper(btrim(coalesce(l->>'shade_no', ''))), '') end,
       nullif(l->>'re_id', '')::uuid, nullif(l->>'program_kg', '')::numeric,
       nullif(l->>'target_gsm', '')::numeric, nullif(upper(btrim(coalesce(l->>'target_dia', ''))), ''))
    returning id into v_line;
    if v_chain = 'multiple' and jsonb_typeof(l->'step_rates') = 'array' then
      for sr in select * from jsonb_array_elements(l->'step_rates') loop
        insert into public.process_order_line_step_rates (line_id, sno, process_id, sub_category_id, basic_rate, rate_auto)
        values (v_line, (sr->>'sno')::integer, (sr->>'process_id')::uuid, nullif(sr->>'sub_category_id', '')::uuid,
                round(coalesce(nullif(sr->>'basic_rate', '')::numeric, 0), 3), coalesce((sr->>'rate_auto')::boolean, true));
      end loop;
    end if;
    v_i := v_i + 1;
  end loop;

  v_i := 0;
  for c in select * from jsonb_array_elements(coalesce(p_chain, '[]'::jsonb)) loop
    v_i := v_i + 1;
    insert into public.process_order_chain_steps (process_order_id, sno, process_id, sub_category_id, loss_pct)
    values (o.id, v_i, (c->>'process_id')::uuid, nullif(c->>'sub_category_id', '')::uuid, coalesce(nullif(c->>'loss_pct', '')::numeric, 0));
  end loop;

  select coalesce(sum(x.amount), 0) into v_tot from public.process_order_lines x where x.process_order_id = o.id;

  update public.process_orders set
    vendor_id        = coalesce(nullif(p_header->>'vendor_id', '')::uuid, vendor_id),
    chain_type       = v_chain,
    sub_category_id  = nullif(p_header->>'sub_category_id', '')::uuid,
    sales_order_id   = nullif(p_header->>'sales_order_id', '')::uuid,
    order_date       = coalesce(nullif(p_header->>'order_date', '')::date, order_date),
    expected_date    = nullif(p_header->>'expected_date', '')::date,
    allowed_loss_pct = nullif(p_header->>'allowed_loss_pct', '')::numeric,
    gst_rate_pct     = nullif(p_header->>'gst_rate_pct', '')::numeric,
    notes            = nullif(upper(btrim(coalesce(p_header->>'notes', ''))), ''),
    total_amount     = round(v_tot, 2),
    rate_approval    = null,
    rate_approval_note = null
   where id = o.id;
end;
$function$;

revoke all on function public.processing_draft_replace(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.processing_draft_replace(uuid, jsonb, jsonb, jsonb) to authenticated;
