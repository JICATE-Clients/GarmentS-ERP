-- 0869 · EDIT A DRAFT PROCESSING DELIVERY (user 2026-11-17, "continue to build next step").
--
-- A draft could only be sent or cancelled — and a rate the MD REJECTED meant "cancel and raise it again".
-- `processing_draft_replace(order, header, lines, chain)` rewrites a draft in ONE transaction: the header
-- fields, every line and the chain steps — and clears the MD's previous answer (rate_approval → null), so
-- the next Delivery Now asks again if a Net Rate is still over the RE budget (0863).
--
-- WHY A FUNCTION, NOT delete + insert FROM THE APP. `process_order_lines_delete` asks `stores:delete`; for
-- a user who may EDIT but not delete, RLS turns the delete into 0 rows SILENTLY and the insert then doubles
-- every line — the bug AGENTS.md records for the order editors (0678). Here the right asked is `stores:edit`,
-- and the delete and the insert commit together or not at all.
--
-- Refused: not a processing delivery (no process), not a draft, the MD is deciding (pending), or any DC
-- already raised on it.

create or replace function public.processing_draft_replace(p_order_id uuid, p_header jsonb, p_lines jsonb, p_chain jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  o     record;
  l     jsonb;
  c     jsonb;
  v_kg  uuid;
  v_i   integer := 0;
  v_tot numeric := 0;
  v_kind text;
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

  delete from public.process_order_lines where process_order_id = o.id;
  delete from public.process_order_chain_steps where process_order_id = o.id;

  for l in select * from jsonb_array_elements(p_lines) loop
    insert into public.process_order_lines
      (process_order_id, item_id, description, sent_qty, received_qty, uom_id, rate, amount, sort_order, process_id,
       color_name, shade_group, sales_order_id, program_kg, target_gsm, target_dia)
    values
      (o.id, (l->>'item_id')::uuid, upper(btrim(coalesce(l->>'description', ''))), round((l->>'dispatch_kg')::numeric, 3), 0, v_kg,
       coalesce(nullif(l->>'rate', '')::numeric, 0),
       round((l->>'dispatch_kg')::numeric * coalesce(nullif(l->>'rate', '')::numeric, 0), 2),
       v_i, o.process_id,
       case when v_kind = 'dyeing' then nullif(upper(btrim(coalesce(l->>'color_name', ''))), '') end,
       case when v_kind = 'dyeing' then nullif(l->>'shade_group', '') end,
       nullif(l->>'re_id', '')::uuid, nullif(l->>'program_kg', '')::numeric,
       nullif(l->>'target_gsm', '')::numeric, nullif(upper(btrim(coalesce(l->>'target_dia', ''))), ''));
    v_tot := v_tot + (l->>'dispatch_kg')::numeric * coalesce(nullif(l->>'rate', '')::numeric, 0);
    v_i := v_i + 1;
  end loop;

  v_i := 0;
  for c in select * from jsonb_array_elements(coalesce(p_chain, '[]'::jsonb)) loop
    v_i := v_i + 1;
    insert into public.process_order_chain_steps (process_order_id, sno, process_id, loss_pct)
    values (o.id, v_i, (c->>'process_id')::uuid, coalesce(nullif(c->>'loss_pct', '')::numeric, 0));
  end loop;

  update public.process_orders set
    vendor_id        = coalesce(nullif(p_header->>'vendor_id', '')::uuid, vendor_id),
    chain_type       = coalesce(nullif(p_header->>'chain_type', ''), chain_type),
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
comment on function public.processing_draft_replace(uuid, jsonb, jsonb, jsonb) is
  'Rewrite a DRAFT processing delivery in one transaction (0869): header, lines, chain; clears the MD''s previous answer. Asks stores:edit, never stores:delete.';
