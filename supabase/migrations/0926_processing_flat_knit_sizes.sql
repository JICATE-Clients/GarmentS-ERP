-- 0926 · PROCESSING DELIVERY REDESIGN, PHASE 3 — FLAT KNIT IN PIECES AND KG, SIZE BY SIZE (client 2026-11-20).
-- Plan: doc/process/processing-delivery-redesign-plan.md (decision U4: recorded on the DC, stock stays kg).
--
-- "Flat Knit (Collars/Cuffs): must automatically expand inline rows per size (S, M, L, XL) requesting both
-- Pieces and Weight, without popups." The knitting GRN already receives them that way (0923); a processing
-- delivery now SENDS them that way too. The sizes and planned pieces are the RE's current Fabric BOM's.
--
--   process_order_lines.pieces        — the line's pieces (Σ of its size rows).
--   process_order_line_sizes          — one row per size: pieces + kg; Σ kg = the line's sent kg.
--
-- Stock still moves in kg (the ledger's unit); Stock On Hold still checks kg. Rows go with their line
-- (ON DELETE CASCADE), so the draft save's delete-and-reinsert and the LIFO delete (0873) need nothing.
-- processing_draft_replace re-created FROM ITS LIVE BODY (0925's), adding pieces + sizes.

alter table public.process_order_lines
  add column if not exists pieces integer check (pieces is null or pieces > 0);
comment on column public.process_order_lines.pieces is 'Flat knit: pieces sent (Σ of process_order_line_sizes) (0926).';

create table if not exists public.process_order_line_sizes (
  id         uuid primary key default gen_random_uuid(),
  line_id    uuid not null references public.process_order_lines(id) on delete cascade,
  size_id    uuid not null references public.config_lookups(id),
  pieces     integer not null check (pieces > 0),
  net_kg     numeric(14,3) not null check (net_kg > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (line_id, size_id)
);
comment on table public.process_order_line_sizes is
  'A flat-knit processing line''s sizes — pieces and kg each; Σ kg = the line''s sent kg (0926).';
create index if not exists idx_pols_line on public.process_order_line_sizes(line_id);

-- location-scope: follows process_orders.location_id through its line (lv_process_order_lines), as 0921.
alter table public.process_order_line_sizes enable row level security;
drop policy if exists polsz_select on public.process_order_line_sizes;
create policy polsz_select on public.process_order_line_sizes for select to authenticated
  using ((select public.has_permission('stores', 'view')) and public.lv_process_order_lines(line_id));
drop policy if exists polsz_insert on public.process_order_line_sizes;
create policy polsz_insert on public.process_order_line_sizes for insert to authenticated
  with check (((select public.has_permission('stores', 'edit')) or (select public.has_permission('stores', 'create')))
              and public.lv_process_order_lines(line_id));
drop policy if exists polsz_update on public.process_order_line_sizes;
create policy polsz_update on public.process_order_line_sizes for update to authenticated
  using ((select public.has_permission('stores', 'edit')) and public.lv_process_order_lines(line_id))
  with check ((select public.has_permission('stores', 'edit')) and public.lv_process_order_lines(line_id));
-- A line table: edit OR delete may remove a row (AGENTS.md, 0678) — the draft save rewrites its lines.
drop policy if exists polsz_delete on public.process_order_line_sizes;
create policy polsz_delete on public.process_order_line_sizes for delete to authenticated
  using (((select public.has_permission('stores', 'edit')) or (select public.has_permission('stores', 'delete')))
         and public.lv_process_order_lines(line_id));
grant select, insert, update, delete on public.process_order_line_sizes to authenticated;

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
  z     jsonb;
  v_k   integer;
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
       color_name, shade_group, shade_no, sales_order_id, program_kg, target_gsm, target_dia, rolls, pieces)
    values
      (o.id, (l->>'item_id')::uuid, upper(btrim(coalesce(l->>'description', ''))), round((l->>'dispatch_kg')::numeric, 3), 0, v_kg,
       coalesce(nullif(l->>'rate', '')::numeric, 0),
       round((l->>'dispatch_kg')::numeric * coalesce(nullif(l->>'rate', '')::numeric, 0), 2),
       v_i, o.process_id,
       case when v_kind = 'dyeing' then nullif(upper(btrim(coalesce(l->>'color_name', ''))), '') end,
       case when v_kind = 'dyeing' then nullif(l->>'shade_group', '') end,
       case when v_kind = 'dyeing' then nullif(upper(btrim(coalesce(l->>'shade_no', ''))), '') end,
       nullif(l->>'re_id', '')::uuid, nullif(l->>'program_kg', '')::numeric,
       nullif(l->>'target_gsm', '')::numeric, nullif(upper(btrim(coalesce(l->>'target_dia', ''))), ''),
       nullif(l->>'rolls', '')::integer, nullif(l->>'pieces', '')::integer)
    returning id into v_line;
    -- 0926: a flat-knit line's sizes; their kg must add up to the line's.
    if jsonb_typeof(l->'sizes') = 'array' and jsonb_array_length(l->'sizes') > 0 then
      if abs(coalesce((select sum((x->>'net_kg')::numeric) from jsonb_array_elements(l->'sizes') x), 0) - round((l->>'dispatch_kg')::numeric, 3)) > 0.001 then
        raise exception '%: the sizes'' weights do not add up to the line''s kg', upper(btrim(coalesce(l->>'description', ''))) using errcode = 'P0001';
      end if;
      v_k := 0;
      for z in select * from jsonb_array_elements(l->'sizes') loop
        insert into public.process_order_line_sizes (line_id, size_id, pieces, net_kg, sort_order)
        values (v_line, (z->>'size_id')::uuid, (z->>'pieces')::integer, round((z->>'net_kg')::numeric, 3), v_k);
        v_k := v_k + 1;
      end loop;
    end if;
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
    insert into public.process_order_chain_steps (process_order_id, sno, process_id, sub_category_id, loss_pct, basic_rate, rate_auto)
    values (o.id, v_i, (c->>'process_id')::uuid, nullif(c->>'sub_category_id', '')::uuid, coalesce(nullif(c->>'loss_pct', '')::numeric, 0),
            round(nullif(c->>'basic_rate', '')::numeric, 3), coalesce((c->>'rate_auto')::boolean, true));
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
