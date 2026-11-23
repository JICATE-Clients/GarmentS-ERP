-- 0877 — Processing Store: fabric on the shared store screens, and Fabric Returns.
-- Plan: doc/process/processing-store-plan.md (user 2026-11-19, "go" on P1 shared screens,
-- P2 statuses unchanged, P3 Fabric Returns now / debit note later).
--
-- NO SECOND LEDGER. Opening Stock, Stock Transfer and Stock Adjustment already write
-- `stock_ledger`, which Stock Statement, FIFO and Processing Delivery all read. This adds what
-- fabric needs on top of them:
--
-- 1. OPENING STOCK STATES THE FABRIC STAGE. An opening line is the first row a lot ever has,
--    so 0864's inheritance has nothing to copy and the fabric posted Unstaged. A fabric line
--    now carries `fabric_stage_id` (required to post), written to the ledger explicitly —
--    `stamp_stock_stage` keeps a stated stage. Both functions re-created FROM THEIR LIVE
--    BODIES (0801); the only changes are the column and the check.
-- 2. "PROCESS LOSS" joins the Stock Adjustment reasons.
-- 3. FABRIC RETURNS — unprocessed fabric back from a processor. The same document as the
--    Delivery Return (0797: same item back, no loss, no bill): a `dc_returns` row + lines,
--    written only by `processing_fabric_return_post`, for a PROCESSING DC (dc_kind 'process'
--    on a non-knitting process order). It
--      * caps each line at sent − returned − written off (a receipt's input used is in
--        `returned_qty` already, 0787), and adds to `returned_qty`, so Close (0866) and the
--        strict-LIFO delete (0873) see it with no change;
--      * moves the kg out of the Processing store into the store / bin picked, keeping the
--        LOT — so `transfer_in` reads the lot's stage from the Processing store, the stage
--        it was SENT at (greige stays greige, never the process's output);
--      * STATES THE OWNER (knit_line_owner) on both rows — `stock_owner_for` has no branch
--        for 'dc_return', and without it the RE's fabric would come back as General Stock.
--    `dc_return_post` (General DCs) is untouched.

-- ---------- 1. Opening stock stage ----------
alter table public.opening_stock_lines
  add column if not exists fabric_stage_id uuid references public.config_lookups(id) on delete restrict;

create or replace function public.opening_stock_save(p_id uuid, p_doc jsonb, p_lines jsonb, p_post boolean)
 returns uuid
 language plpgsql
 set search_path to ''
as $function$
declare
  v_id uuid := p_id;
  v_status text;
  v_line jsonb;
  v_bin jsonb;
  v_line_id uuid;
  v_i int := 0;
  v_j int;
  v_kind text := coalesce(nullif(p_doc->>'group_kind', ''), 'general');
begin
  if v_id is null then
    insert into public.opening_stocks
      (store_id, opening_date, stock_type, group_kind, garment_order_id, iwo_id, notes, status)
    values (
      (p_doc->>'store_id')::uuid,
      (p_doc->>'opening_date')::date,
      coalesce(nullif(p_doc->>'stock_type', ''), 'accepted'),
      v_kind,
      case when v_kind = 're' then nullif(p_doc->>'garment_order_id', '')::uuid end,
      case when v_kind in ('iwo', 'swo') then nullif(p_doc->>'iwo_id', '')::uuid end,
      nullif(btrim(p_doc->>'notes'), ''),
      'draft')
    returning id into v_id;
  else
    select status into v_status from public.opening_stocks where id = v_id for update;
    if not found then raise exception 'Opening stock not found'; end if;
    if v_status <> 'draft' then raise exception 'A posted opening stock cannot be changed'; end if;
    update public.opening_stocks set
      store_id = (p_doc->>'store_id')::uuid,
      opening_date = (p_doc->>'opening_date')::date,
      stock_type = coalesce(nullif(p_doc->>'stock_type', ''), 'accepted'),
      group_kind = v_kind,
      garment_order_id = case when v_kind = 're' then nullif(p_doc->>'garment_order_id', '')::uuid end,
      iwo_id = case when v_kind in ('iwo', 'swo') then nullif(p_doc->>'iwo_id', '')::uuid end,
      notes = nullif(btrim(p_doc->>'notes'), '')
    where id = v_id;
    delete from public.opening_stock_lines where opening_stock_id = v_id;
  end if;

  for v_line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    insert into public.opening_stock_lines
      (opening_stock_id, item_id, store_id, lot_no, ref_no, ref_date, bags, bag_weight,
       quantity, rate, uom_id, note, sort_order, fabric_stage_id)
    values (
      v_id,
      (v_line->>'item_id')::uuid,
      nullif(v_line->>'store_id', '')::uuid,
      nullif(upper(btrim(v_line->>'lot_no')), ''),
      nullif(upper(btrim(v_line->>'ref_no')), ''),
      nullif(v_line->>'ref_date', '')::date,
      nullif(v_line->>'bags', '')::numeric,
      nullif(v_line->>'bag_weight', '')::numeric,
      coalesce(nullif(v_line->>'quantity', '')::numeric, 0),
      nullif(v_line->>'rate', '')::numeric,
      nullif(v_line->>'uom_id', '')::uuid,
      nullif(btrim(v_line->>'note'), ''),
      v_i,
      case when public.is_fabric_item((v_line->>'item_id')::uuid) then nullif(v_line->>'fabric_stage_id', '')::uuid end)
    returning id into v_line_id;
    v_j := 0;
    for v_bin in select * from jsonb_array_elements(coalesce(v_line->'bins', '[]'::jsonb)) loop
      insert into public.opening_stock_line_bins (line_id, bin_id, qty, sort_order)
      values (v_line_id, (v_bin->>'bin_id')::uuid, (v_bin->>'qty')::numeric, v_j);
      v_j := v_j + 1;
    end loop;
    v_i := v_i + 1;
  end loop;

  if p_post then perform public.opening_stock_post(v_id); end if;
  return v_id;
end;
$function$;

create or replace function public.opening_stock_post(p_id uuid)
 returns void
 language plpgsql
 set search_path to ''
as $function$
declare
  d record;
  l record;
  b record;
  v_unit uuid;
  v_store record;
  v_split numeric;
  v_n int := 0;
begin
  select o.*, st.location_id as unit_id into d
    from public.opening_stocks o join public.stores st on st.id = o.store_id
   where o.id = p_id
   for update of o;
  if not found then raise exception 'Opening stock not found'; end if;
  if d.status <> 'draft' then raise exception 'Only a draft opening stock can be posted'; end if;
  if d.opening_date is null then raise exception 'Opening date is required'; end if;
  v_unit := d.unit_id;

  for l in
    select ol.*, coalesce(it.name, 'Line ' || (ol.sort_order + 1)) as item_name
      from public.opening_stock_lines ol
      left join public.items it on it.id = ol.item_id
     where ol.opening_stock_id = p_id
     order by ol.sort_order
  loop
    if coalesce(l.quantity, 0) <= 0 then
      raise exception '%: the opening qty must be more than zero', l.item_name;
    end if;
    if l.rate is null or l.rate < 0 then
      raise exception '%: the rate is required', l.item_name;
    end if;
    -- 0877: a fabric's first row must say greige or dyed, or it posts Unstaged.
    if public.is_fabric_item(l.item_id) and l.fabric_stage_id is null then
      raise exception '%: pick the fabric stage (Greige, Dyed …)', l.item_name;
    end if;

    select id, location_id, store_type, name into v_store
      from public.stores where id = coalesce(l.store_id, d.store_id);
    if v_store.location_id is distinct from v_unit then
      raise exception '%: % is in another unit', l.item_name, v_store.name;
    end if;
    if d.stock_type = 'accepted' and v_store.store_type = 'rejection' then
      raise exception '%: Accepted stock cannot go into %', l.item_name, v_store.name;
    end if;
    if d.stock_type <> 'accepted' and v_store.store_type <> 'rejection' then
      raise exception '%: % stock goes into the Rejection store', l.item_name, initcap(d.stock_type);
    end if;

    select coalesce(sum(qty), 0) into v_split from public.opening_stock_line_bins where line_id = l.id;
    if v_split > 0 then
      if v_split <> l.quantity then
        raise exception '%: the bins hold %, the opening qty is %', l.item_name, v_split, l.quantity;
      end if;
      for b in
        select ob.bin_id, ob.qty, bn.store_id as bin_store, bn.bin_code
          from public.opening_stock_line_bins ob join public.bins bn on bn.id = ob.bin_id
         where ob.line_id = l.id order by ob.sort_order
      loop
        if b.bin_store is distinct from v_store.id then
          raise exception '%: bin % is not in %', l.item_name, b.bin_code, v_store.name;
        end if;
        insert into public.stock_ledger
          (store_id, bin_id, item_id, movement_type, quantity, txn_date, rate, uom_id, lot_no,
           location_id, reference_type, reference_id, note, fabric_stage_id)
        values
          (v_store.id, b.bin_id, l.item_id, 'adjust_in', b.qty, d.opening_date, l.rate, l.uom_id,
           nullif(upper(btrim(l.lot_no)), ''), v_unit, 'opening_stock', p_id, 'Opening stock ' || d.code, l.fabric_stage_id);
      end loop;
    else
      insert into public.stock_ledger
        (store_id, item_id, movement_type, quantity, txn_date, rate, uom_id, lot_no,
         location_id, reference_type, reference_id, note, fabric_stage_id)
      values
        (v_store.id, l.item_id, 'adjust_in', l.quantity, d.opening_date, l.rate, l.uom_id,
         nullif(upper(btrim(l.lot_no)), ''), v_unit, 'opening_stock', p_id, 'Opening stock ' || d.code, l.fabric_stage_id);
    end if;
    v_n := v_n + 1;
  end loop;

  if v_n = 0 then raise exception 'Nothing to post — add at least one line'; end if;
  update public.opening_stocks set status = 'posted', posted_at = now() where id = p_id;
end;
$function$;

-- ---------- 2. Process Loss reason ----------
alter table public.stock_adjustment_lines drop constraint if exists stock_adjustment_lines_reason_check;
alter table public.stock_adjustment_lines add constraint stock_adjustment_lines_reason_check
  check (reason in ('moisture', 'recount', 'damage', 'process_loss', 'other'));

-- ---------- 3. Fabric Returns ----------
create or replace function public.processing_fabric_return_post(p_dc_id uuid, p_lines jsonb, p_header jsonb)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  d record;
  o record;
  l record;
  j jsonb;
  v_proc uuid;
  v_return uuid;
  v_date date;
  v_left numeric;
  v_ret numeric;
  v_store uuid;
  v_bin uuid;
  v_lot text;
  v_re uuid;
  v_iwo uuid;
  v_n integer := 0;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to take fabric back from a processor' using errcode = '42501';
  end if;
  select * into d from public.delivery_challans where id = p_dc_id for update;
  if not found or d.dc_kind <> 'process' or d.process_order_id is null then
    raise exception 'Processing DC not found' using errcode = 'P0002';
  end if;
  select * into o from public.process_orders where id = d.process_order_id;
  if o.process_id is null or o.process_type = 'knitting' then
    raise exception 'DC % is not a processing delivery — knitting yarn comes back on Knitting ▸ Yarn Returns', coalesce(d.code, '') using errcode = 'P0001';
  end if;
  if not public.is_current_location(d.location_id) then
    raise exception 'Fabric comes back to the unit that sent it — switch unit in the top bar' using errcode = '42501';
  end if;
  if d.status not in ('issued', 'partially_returned') then
    raise exception 'DC % is %, not out with the processor', coalesce(d.code, ''), d.status using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'No lines to return' using errcode = 'P0001';
  end if;

  select id into v_proc from public.stores
   where location_id = d.location_id and store_type = 'processing' and is_active order by code limit 1;
  if v_proc is null then
    raise exception 'This unit has no Processing store — set one up under Stores first' using errcode = 'P0001';
  end if;

  v_date := coalesce(nullif(p_header->>'return_date', '')::date, current_date);
  insert into public.dc_returns (delivery_challan_id, location_id, return_date, party_dc_no, notes, status)
  values (p_dc_id, d.location_id, v_date,
          nullif(upper(btrim(coalesce(p_header->>'party_dc_no', ''))), ''),
          nullif(upper(btrim(coalesce(p_header->>'notes', ''))), ''), 'posted')
  returning id into v_return;

  for j in select * from jsonb_array_elements(p_lines) loop
    select * into l from public.dc_line_items
     where id = nullif(j->>'dc_line_id', '')::uuid and delivery_challan_id = p_dc_id for update;
    if not found then
      raise exception 'A line does not belong to DC %', coalesce(d.code, '') using errcode = 'P0001';
    end if;
    v_ret := coalesce(nullif(j->>'returned_qty', '')::numeric, 0);
    continue when v_ret = 0;
    if v_ret < 0 then
      raise exception '%: returned kg cannot be negative', l.description using errcode = 'P0001';
    end if;
    v_left := coalesce(l.sent_qty, 0) - coalesce(l.returned_qty, 0) - coalesce(l.shortage_qty, 0);
    if v_ret > v_left + 0.0005 then
      raise exception '%: only % kg is still at the processor', l.description, round(v_left, 3) using errcode = 'P0001';
    end if;
    v_store := nullif(j->>'store_id', '')::uuid;
    v_bin := nullif(j->>'bin_id', '')::uuid;
    if v_store is null or not exists (
      select 1 from public.stores s where s.id = v_store and s.location_id = d.location_id
         and s.store_type not in ('transit', 'processing', 'rejection')) then
      raise exception '%: pick a store of this unit to take it back into', l.description using errcode = 'P0001';
    end if;
    if v_bin is not null and not exists (select 1 from public.bins b where b.id = v_bin and b.store_id = v_store) then
      raise exception '%: that bin is not in the store picked', l.description using errcode = 'P0001';
    end if;
    -- THE LOT IS KEPT — it is what carries the stage it was sent at (see header).
    v_lot := nullif(upper(btrim(coalesce(l.lot_no, ''))), '');
    select x.garment_order_id, x.iwo_id into v_re, v_iwo from public.knit_line_owner(l.process_order_line_id) x;

    insert into public.stock_ledger
      (store_id, bin_id, item_id, movement_type, quantity, counterparty_store_id, txn_date, location_id,
       reference_type, reference_id, lot_no, note, garment_order_id, iwo_id)
    values
      (v_proc, null, l.item_id, 'transfer_out', v_ret, v_store, v_date, d.location_id,
       'dc_return', v_return, v_lot, 'Fabric back unprocessed on ' || coalesce(d.code, ''), v_re, v_iwo),
      (v_store, v_bin, l.item_id, 'transfer_in', v_ret, v_proc, v_date, d.location_id,
       'dc_return', v_return, v_lot, 'Returned unprocessed on ' || coalesce(d.code, ''), v_re, v_iwo);

    insert into public.dc_return_lines
      (return_id, dc_line_id, item_id, returned_qty, close_balance, closed_qty, close_reason, store_id, bin_id, lot_no, sort_order)
    values (v_return, l.id, l.item_id, v_ret, false, 0, null, v_store, v_bin, v_lot, v_n);

    update public.dc_line_items
       set returned_qty = coalesce(returned_qty, 0) + v_ret, returned_on = v_date
     where id = l.id;
    v_n := v_n + 1;
  end loop;

  if v_n = 0 then
    raise exception 'Enter the kg that came back on at least one line' using errcode = 'P0001';
  end if;

  update public.delivery_challans dc
     set status = case when not exists (
                         select 1 from public.dc_line_items x
                          where x.delivery_challan_id = dc.id
                            and coalesce(x.returned_qty, 0) + coalesce(x.shortage_qty, 0) < coalesce(x.sent_qty, 0) - 0.0005)
                       then 'closed' else 'partially_returned' end,
         received_at = now(), received_by = auth.uid()
   where dc.id = p_dc_id;

  return v_return;
end;
$function$;

revoke all on function public.processing_fabric_return_post(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.processing_fabric_return_post(uuid, jsonb, jsonb) to authenticated;
