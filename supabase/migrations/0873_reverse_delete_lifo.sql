-- 0873 · REVERSE DELETION ONLY — STRICT LIFO ACROSS KNITTING AND PROCESSING (user 2026-11-19).
--
-- The chain, oldest first:
--   1. Knitting Order + its yarn DCs
--   2. Knitting Fabric Receipt (PRC)
--   3. Processing Delivery + its Process DC (dyeing / finishing)
--   4. Processing Fabric Receipt (GRN, dc_receipts)
-- A stage is deleted only while nothing of the NEXT stage stands on it. Each refusal names the
-- document that is in the way, so the operator knows what to delete first.
--
-- THIS REVERSES 0849 FOR STAGE 1, DELIBERATELY. On 2026-11-14 the user chose "Any stage, reverse
-- all": knitting_order_delete reversed the close, every receipt and every yarn DC in one call. On
-- 2026-11-19 the user chose strict LIFO instead ("Strict LIFO (Recommended)"), so a Knitting Order
-- with a receipt or a sent yarn DC is now REFUSED, and the operator deletes the receipt, undoes the
-- DC (and reopens a closed order) first. knitting_order_reverse_close (0856) stays — Reopen uses it.
--
-- HOW "A LATER STAGE STANDS ON IT" IS TESTED. Not by a document link (fabric from a receipt is not
-- tied to the DC that later carries it), but by the stock itself, the test 0839 / 0841 already use:
-- the reversal must be able to take back what the document put in that store · bin · item · lot.
-- If the lot has gone below what came in, something downstream used it — a Processing DC, a cutting
-- issue, a transfer — and stock_outflow_docs() names it.
--
-- Stages 3 and 4 were not reversible at all before this:
--   * processing_dc_undo            — a sent Process DC with nothing back: greige back in its bin,
--                                     at the stage it left at (the row's own fabric_stage_id).
--   * processing_delivery_delete    — undoes every sent DC, then deletes the delivery; refused while
--                                     any Processing GRN stands on it.
--   * processing_receipt_delete     — mirrors the receipt's stock, gives back the DC line's balance,
--                                     the delivery line's received qty, drops the draft bill.
-- Every mirror row copies the original row's fabric_stage_id, so the stage trigger (0864) never
-- re-derives it from the lot's latest inflow.
--
-- knitting_receipt_delete is PATCHED from its live body (pg_proc 2026-11-19, = 0839): only the
-- "lot already issued or moved" sentence now names the DC that took it.

-- 0. Who took stock out of a store · bin · item · lot — for the refusal sentences. ------------------
create or replace function public.stock_outflow_docs(p_store uuid, p_bin uuid, p_item uuid, p_lot text, p_since timestamptz)
returns text
language sql
stable
security definer
set search_path to 'public'
as $function$
  select string_agg(distinct coalesce(d.code, 'a DC'), ', ')
    from public.stock_ledger s
    join public.delivery_challans d on d.id = s.reference_id
   where s.reference_type = 'delivery_challan'
     and s.movement_type = 'transfer_out'
     and s.store_id = p_store and s.item_id = p_item
     and s.bin_id is not distinct from p_bin and s.lot_no is not distinct from p_lot
     and s.created_at >= p_since
     and d.status <> 'cancelled';
$function$;
revoke all on function public.stock_outflow_docs(uuid, uuid, uuid, text, timestamptz) from public, anon, authenticated;

-- 1. STAGE 1 — Knitting Order: refused while a receipt or a sent yarn DC stands on it. --------------
create or replace function public.knitting_order_delete(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o record;
  v_dcs uuid[];
  v_codes text;
begin
  if not public.has_permission('stores', 'delete') then
    raise exception 'You do not have permission to delete a knitting order' using errcode = '42501';
  end if;
  select * into o from public.process_orders where id = p_order_id for update;
  if not found or o.process_type <> 'knitting' then
    raise exception 'Knitting order not found' using errcode = 'P0002';
  end if;
  if not public.is_current_location(o.location_id) then
    raise exception 'A knitting order is deleted in its own unit — switch unit in the top bar' using errcode = '42501';
  end if;

  if o.status in ('closed', 'received') or coalesce(o.close_pending, false) then
    raise exception 'Cannot delete Knitting Order %. It is closed — reopen it, delete its receipts and undo its yarn DCs first',
      coalesce(o.code, '') using errcode = 'P0001';
  end if;
  select string_agg(coalesce(k.code, 'a receipt'), ', ' order by k.created_at desc) into v_codes
    from public.knitting_receipts k where k.process_order_id = o.id;
  if v_codes is not null then
    raise exception 'Cannot delete Knitting Order %. Fabric receipts exist (%) — delete them first',
      coalesce(o.code, ''), v_codes using errcode = 'P0001';
  end if;
  if exists (select 1 from public.knitting_receipt_yarns where process_order_id = o.id) then
    raise exception 'Cannot delete Knitting Order %. Yarn on it was returned, moved or written off — reverse that first',
      coalesce(o.code, '') using errcode = 'P0001';
  end if;
  select string_agg(distinct coalesce(d.code, 'a DC'), ', ') into v_codes
    from public.dc_line_items x
    join public.delivery_challans d on d.id = x.delivery_challan_id
    join public.process_order_lines pol on pol.id = x.process_order_line_id
   where pol.process_order_id = o.id and d.status not in ('draft', 'cancelled');
  if v_codes is not null then
    raise exception 'Cannot delete Knitting Order %. Yarn DC % is out to the knitter — undo it first',
      coalesce(o.code, ''), v_codes using errcode = 'P0001';
  end if;

  -- What is left is paper: draft DCs (moved nothing) and undone DCs (cancelled).
  select array_agg(distinct x.delivery_challan_id) into v_dcs
    from public.dc_line_items x join public.process_order_lines pol on pol.id = x.process_order_line_id
   where pol.process_order_id = o.id;
  if v_dcs is not null then
    if exists (select 1 from public.dc_line_items x
                where x.delivery_challan_id = any (v_dcs)
                  and (x.process_order_line_id is null
                       or x.process_order_line_id not in (select id from public.process_order_lines where process_order_id = o.id))) then
      raise exception 'A DC on % also carries another knitting order''s yarn — cancel this order instead', coalesce(o.code, 'this order')
        using errcode = 'P0001';
    end if;
    delete from public.delivery_challans where id = any (v_dcs);
  end if;
  delete from public.process_orders where id = o.id;
  return o.code;
end;
$function$;
revoke all on function public.knitting_order_delete(uuid) from public, anon;
grant execute on function public.knitting_order_delete(uuid) to authenticated;

-- 2. STAGE 2 — Knitting Fabric Receipt: live body, the refusal now names the Processing DC. ----------
create or replace function public.knitting_receipt_delete(p_receipt_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  k  record;
  o  record;
  r  record;
  v_have numeric;
  v_by text;
begin
  if not public.has_permission('stores', 'delete') then
    raise exception 'You do not have permission to delete a knitting receipt' using errcode = '42501';
  end if;
  select * into k from public.knitting_receipts where id = p_receipt_id for update;
  if not found then
    raise exception 'Receipt not found' using errcode = 'P0002';
  end if;
  select * into o from public.process_orders where id = k.process_order_id for update;
  if not public.is_current_location(k.location_id) then
    raise exception 'A receipt is deleted in the unit that posted it — switch unit in the top bar' using errcode = '42501';
  end if;
  if o.status not in ('in_process', 'partially_received') then
    raise exception 'Knitting order % is %: its receipts can no longer be deleted', coalesce(o.code, ''), o.status
      using errcode = 'P0001';
  end if;
  if k.payable_id is not null and exists (select 1 from public.payables where id = k.payable_id and status <> 'draft') then
    raise exception 'The knitter''s bill for % is no longer a draft in Payables — it cannot be deleted', coalesce(k.code, 'this receipt')
      using errcode = 'P0001';
  end if;

  for r in
    select store_id, bin_id, item_id, lot_no, location_id, garment_order_id, iwo_id, max(rate) as rate,
           sum(case when movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in') then quantity else -quantity end) as q
      from public.stock_ledger
     where reference_type = 'knitting_receipt' and reference_id = p_receipt_id
     group by store_id, bin_id, item_id, lot_no, location_id, garment_order_id, iwo_id
     order by 9 desc
  loop
    if r.q > 0.0005 then
      select coalesce(sum(case when movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in') then quantity else -quantity end), 0)
        into v_have
        from public.stock_ledger
       where store_id = r.store_id and item_id = r.item_id
         and bin_id is not distinct from r.bin_id and lot_no is not distinct from r.lot_no;
      if v_have < r.q - 0.0005 then
        v_by := public.stock_outflow_docs(r.store_id, r.bin_id, r.item_id, r.lot_no, k.created_at);
        if v_by is not null then
          raise exception 'Cannot delete Knitting GRN %. Greige fabric (lot %) issued on Processing DC % — delete that delivery first',
            coalesce(k.code, ''), coalesce(r.lot_no, '—'), v_by using errcode = 'P0001';
        end if;
        raise exception 'Lot % from % has already been issued or moved (% kg left of %) — it cannot be deleted',
          coalesce(r.lot_no, '—'), coalesce(k.code, 'this receipt'), round(v_have, 3), round(r.q, 3) using errcode = 'P0001';
      end if;
      insert into public.stock_ledger
        (store_id, bin_id, item_id, movement_type, quantity, txn_date, rate, location_id, reference_type, reference_id,
         note, lot_no, garment_order_id, iwo_id)
      values
        (r.store_id, r.bin_id, r.item_id, 'adjust_out', r.q, current_date, r.rate, r.location_id, 'knitting_receipt', p_receipt_id,
         'Receipt ' || coalesce(k.code, '') || ' deleted', r.lot_no, r.garment_order_id, r.iwo_id);
    elsif r.q < -0.0005 then
      insert into public.stock_ledger
        (store_id, bin_id, item_id, movement_type, quantity, txn_date, rate, location_id, reference_type, reference_id,
         note, lot_no, garment_order_id, iwo_id)
      values
        (r.store_id, r.bin_id, r.item_id, 'adjust_in', -r.q, current_date, r.rate, r.location_id, 'knitting_receipt', p_receipt_id,
         'Receipt ' || coalesce(k.code, '') || ' deleted — yarn back at the knitter', r.lot_no, r.garment_order_id, r.iwo_id);
    end if;
  end loop;

  for r in select dc_line_id, sum(qty_kg) as q from public.knitting_receipt_yarns where receipt_id = p_receipt_id group by 1 loop
    update public.dc_line_items set returned_qty = greatest(coalesce(returned_qty, 0) - r.q, 0) where id = r.dc_line_id;
  end loop;
  update public.delivery_challans dc
     set status = case
           when not exists (select 1 from public.dc_line_items x where x.delivery_challan_id = dc.id
                             and coalesce(x.returned_qty, 0) + coalesce(x.shortage_qty, 0) > 0.0005) then 'issued'
           when not exists (select 1 from public.dc_line_items x where x.delivery_challan_id = dc.id
                             and coalesce(x.returned_qty, 0) + coalesce(x.shortage_qty, 0) < x.sent_qty - 0.0005) then 'closed'
           else 'partially_returned' end
   where dc.id in (select x.delivery_challan_id from public.dc_line_items x
                    join public.knitting_receipt_yarns y on y.dc_line_id = x.id where y.receipt_id = p_receipt_id)
     and dc.status in ('issued', 'partially_returned', 'closed');

  delete from public.knitting_receipts where id = p_receipt_id;
  if k.payable_id is not null then
    delete from public.payables where id = k.payable_id;
  end if;

  if not exists (select 1 from public.knitting_receipts where process_order_id = o.id) then
    update public.process_orders set status = 'in_process' where id = o.id and status = 'partially_received';
  end if;
end;
$function$;
revoke all on function public.knitting_receipt_delete(uuid) from public, anon;
grant execute on function public.knitting_receipt_delete(uuid) to authenticated;

-- 3a. STAGE 3 — undo one sent Process DC (processing, not knitting). Internal: the delivery delete
--     below is the way in. Same shape as knitting_dc_undo (0841). -----------------------------------
create or replace function public.processing_dc_undo(p_dc_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  d record;
  r record;
  v_have numeric;
begin
  select * into d from public.delivery_challans where id = p_dc_id for update;
  if not found or d.dc_kind <> 'process' then
    raise exception 'Process DC not found' using errcode = 'P0002';
  end if;
  if d.status <> 'issued' then
    raise exception 'Cannot delete Processing DC %. It is % — only a sent DC with nothing back can be undone',
      coalesce(d.code, ''), d.status using errcode = 'P0001';
  end if;
  if exists (select 1 from public.dc_line_items x where x.delivery_challan_id = p_dc_id
              and (coalesce(x.returned_qty, 0) > 0.0005 or coalesce(x.shortage_qty, 0) > 0.0005))
     or exists (select 1 from public.dc_receipt_lines y join public.dc_line_items x on x.id = y.dc_line_id
                 where x.delivery_challan_id = p_dc_id)
     or exists (select 1 from public.dc_return_lines y join public.dc_line_items x on x.id = y.dc_line_id
                 where x.delivery_challan_id = p_dc_id) then
    raise exception 'Cannot delete Processing DC %. Fabric has come back against it — delete that GRN first', coalesce(d.code, '')
      using errcode = 'P0001';
  end if;

  -- Mirror the DC's own rows: the Processing store's side (positive) is checked before anything moves.
  for r in
    select store_id, bin_id, item_id, lot_no, location_id, garment_order_id, iwo_id, counterparty_store_id, fabric_stage_id,
           max(rate) as rate,
           sum(case when movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in') then quantity else -quantity end) as q
      from public.stock_ledger
     where reference_type = 'delivery_challan' and reference_id = p_dc_id
     group by store_id, bin_id, item_id, lot_no, location_id, garment_order_id, iwo_id, counterparty_store_id, fabric_stage_id
     order by 11 desc
  loop
    if r.q > 0.0005 then
      select coalesce(sum(case when movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in') then quantity else -quantity end), 0)
        into v_have
        from public.stock_ledger
       where store_id = r.store_id and item_id = r.item_id
         and bin_id is not distinct from r.bin_id and lot_no is not distinct from r.lot_no;
      if v_have < r.q - 0.0005 then
        raise exception 'Cannot delete Processing DC %. The fabric is no longer all at the processor (% kg left of %)',
          coalesce(d.code, ''), round(v_have, 3), round(r.q, 3) using errcode = 'P0001';
      end if;
      insert into public.stock_ledger
        (store_id, bin_id, item_id, movement_type, quantity, counterparty_store_id, txn_date, rate, location_id,
         reference_type, reference_id, note, lot_no, garment_order_id, iwo_id, fabric_stage_id)
      values
        (r.store_id, r.bin_id, r.item_id, 'transfer_out', r.q, r.counterparty_store_id, current_date, r.rate, r.location_id,
         'delivery_challan', p_dc_id, 'DC ' || coalesce(d.code, '') || ' undone — fabric back to the store', r.lot_no,
         r.garment_order_id, r.iwo_id, r.fabric_stage_id);
    elsif r.q < -0.0005 then
      insert into public.stock_ledger
        (store_id, bin_id, item_id, movement_type, quantity, counterparty_store_id, txn_date, rate, location_id,
         reference_type, reference_id, note, lot_no, garment_order_id, iwo_id, fabric_stage_id)
      values
        (r.store_id, r.bin_id, r.item_id, 'transfer_in', -r.q, r.counterparty_store_id, current_date, r.rate, r.location_id,
         'delivery_challan', p_dc_id, 'DC ' || coalesce(d.code, '') || ' undone — back in its bin', r.lot_no,
         r.garment_order_id, r.iwo_id, r.fabric_stage_id);
    end if;
  end loop;

  update public.delivery_challans set status = 'cancelled' where id = p_dc_id;
end;
$function$;
revoke all on function public.processing_dc_undo(uuid) from public, anon, authenticated;

-- 3b. STAGE 3 — delete a Processing Delivery: refused while a GRN stands on it; its sent DCs are
--     undone (stock back) and the delivery goes, in one transaction. ---------------------------------
create or replace function public.processing_delivery_delete(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o record;
  v_dc uuid;
  v_dcs uuid[];
  v_codes text;
begin
  if not public.has_permission('stores', 'delete') then
    raise exception 'You do not have permission to delete a processing delivery' using errcode = '42501';
  end if;
  select * into o from public.process_orders where id = p_order_id for update;
  if not found or o.process_type = 'knitting' then
    raise exception 'Processing delivery not found' using errcode = 'P0002';
  end if;
  if not public.is_current_location(o.location_id) then
    raise exception 'A processing delivery is deleted in its own unit — switch unit in the top bar' using errcode = '42501';
  end if;
  if o.status = 'draft' and o.rate_approval = 'pending' then
    raise exception '% is waiting for the MD''s rate approval — wait for the answer, then delete', coalesce(o.code, 'This delivery')
      using errcode = 'P0001';
  end if;

  select string_agg(coalesce(r.code, 'a GRN'), ', ' order by r.created_at desc) into v_codes
    from public.dc_receipts r where r.process_order_id = o.id;
  if v_codes is not null then
    raise exception 'Cannot delete Processing DC %. Processing GRN % is linked — delete the GRN first',
      coalesce(o.code, ''), v_codes using errcode = 'P0001';
  end if;
  if o.status = 'closed' then
    raise exception 'Cannot delete Processing DC %. It is closed and its balance was written off', coalesce(o.code, '')
      using errcode = 'P0001';
  end if;

  select array_agg(distinct x.delivery_challan_id) into v_dcs
    from public.dc_line_items x join public.process_order_lines pol on pol.id = x.process_order_line_id
   where pol.process_order_id = o.id;
  v_dcs := coalesce(v_dcs, '{}') || coalesce((select array_agg(id) from public.delivery_challans where process_order_id = o.id), '{}');
  if exists (select 1 from public.dc_line_items x
              where x.delivery_challan_id = any (v_dcs)
                and (x.process_order_line_id is null
                     or x.process_order_line_id not in (select id from public.process_order_lines where process_order_id = o.id))) then
    raise exception 'A DC on % also carries another delivery''s lines — it cannot be deleted', coalesce(o.code, 'this delivery')
      using errcode = 'P0001';
  end if;
  for v_dc in select id from public.delivery_challans where id = any (v_dcs) and status = 'issued' order by created_at desc loop
    perform public.processing_dc_undo(v_dc);
  end loop;
  if exists (select 1 from public.delivery_challans where id = any (v_dcs) and status not in ('draft', 'cancelled')) then
    raise exception 'Cannot delete Processing DC %. A DC on it could not be taken back', coalesce(o.code, '') using errcode = 'P0001';
  end if;
  delete from public.delivery_challans where id = any (v_dcs);
  delete from public.process_orders where id = o.id;
  return o.code;
end;
$function$;
revoke all on function public.processing_delivery_delete(uuid) from public, anon;
grant execute on function public.processing_delivery_delete(uuid) to authenticated;

-- 4. STAGE 4 — delete a Processing Fabric Receipt (GRN): the reverse of process_receipt_post. --------
create or replace function public.processing_receipt_delete(p_receipt_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  k record;
  o record;
  r record;
  v_have numeric;
  v_by text;
begin
  if not public.has_permission('stores', 'delete') then
    raise exception 'You do not have permission to delete a processing GRN' using errcode = '42501';
  end if;
  select * into k from public.dc_receipts where id = p_receipt_id for update;
  if not found then
    raise exception 'Processing GRN not found' using errcode = 'P0002';
  end if;
  select * into o from public.process_orders where id = k.process_order_id for update;
  if o.process_type = 'knitting' then
    raise exception 'A knitting receipt is deleted on Process ▸ Knitting' using errcode = 'P0001';
  end if;
  if not public.is_current_location(k.location_id) then
    raise exception 'A GRN is deleted in the unit that posted it — switch unit in the top bar' using errcode = '42501';
  end if;
  if o.status in ('closed', 'cancelled') then
    raise exception 'Cannot delete Processing GRN %. Delivery % is % — the receipt is final', coalesce(k.code, ''), coalesce(o.code, ''), o.status
      using errcode = 'P0001';
  end if;
  if k.payable_id is not null and exists (select 1 from public.payables where id = k.payable_id and status <> 'draft') then
    raise exception 'Cannot delete Processing GRN %. The processor''s bill is no longer a draft in Payables', coalesce(k.code, '')
      using errcode = 'P0001';
  end if;

  -- Stock: finished fabric in (checked first) goes out; the input used comes back to the Processing store.
  for r in
    select store_id, bin_id, item_id, lot_no, location_id, garment_order_id, iwo_id, fabric_stage_id, max(rate) as rate,
           sum(case when movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in') then quantity else -quantity end) as q
      from public.stock_ledger
     where reference_type = 'dc_receipt' and reference_id = p_receipt_id
     group by store_id, bin_id, item_id, lot_no, location_id, garment_order_id, iwo_id, fabric_stage_id
     order by 10 desc
  loop
    if r.q > 0.0005 then
      select coalesce(sum(case when movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in') then quantity else -quantity end), 0)
        into v_have
        from public.stock_ledger
       where store_id = r.store_id and item_id = r.item_id
         and bin_id is not distinct from r.bin_id and lot_no is not distinct from r.lot_no;
      if v_have < r.q - 0.0005 then
        v_by := public.stock_outflow_docs(r.store_id, r.bin_id, r.item_id, r.lot_no, k.created_at);
        raise exception 'Cannot delete Processing GRN %. Finished fabric (lot %) has already been issued% (% kg left of %)',
          coalesce(k.code, ''), coalesce(r.lot_no, '—'),
          case when v_by is not null then ' on ' || v_by else ' or consumed' end,
          round(v_have, 3), round(r.q, 3) using errcode = 'P0001';
      end if;
      insert into public.stock_ledger
        (store_id, bin_id, item_id, movement_type, quantity, txn_date, rate, location_id, reference_type, reference_id,
         note, lot_no, garment_order_id, iwo_id, fabric_stage_id)
      values
        (r.store_id, r.bin_id, r.item_id, 'adjust_out', r.q, current_date, r.rate, r.location_id, 'dc_receipt', p_receipt_id,
         'GRN ' || coalesce(k.code, '') || ' deleted', r.lot_no, r.garment_order_id, r.iwo_id, r.fabric_stage_id);
    elsif r.q < -0.0005 then
      insert into public.stock_ledger
        (store_id, bin_id, item_id, movement_type, quantity, txn_date, rate, location_id, reference_type, reference_id,
         note, lot_no, garment_order_id, iwo_id, fabric_stage_id)
      values
        (r.store_id, r.bin_id, r.item_id, 'adjust_in', -r.q, current_date, r.rate, r.location_id, 'dc_receipt', p_receipt_id,
         'GRN ' || coalesce(k.code, '') || ' deleted — fabric back at the processor', r.lot_no, r.garment_order_id, r.iwo_id, r.fabric_stage_id);
    end if;
  end loop;

  -- Balances: the DC line's kg is at the processor again; the delivery line received less.
  for r in select dc_line_id, process_order_line_id, sum(input_used_qty) as used, sum(received_qty) as recv
             from public.dc_receipt_lines where receipt_id = p_receipt_id group by 1, 2 loop
    update public.dc_line_items set returned_qty = greatest(coalesce(returned_qty, 0) - r.used, 0) where id = r.dc_line_id;
    if r.process_order_line_id is not null then
      update public.process_order_lines set received_qty = greatest(coalesce(received_qty, 0) - r.recv, 0) where id = r.process_order_line_id;
    end if;
  end loop;
  update public.delivery_challans dc
     set status = case
           when not exists (select 1 from public.dc_line_items x where x.delivery_challan_id = dc.id
                             and coalesce(x.returned_qty, 0) + coalesce(x.shortage_qty, 0) > 0.0005) then 'issued'
           when not exists (select 1 from public.dc_line_items x where x.delivery_challan_id = dc.id
                             and coalesce(x.returned_qty, 0) + coalesce(x.shortage_qty, 0) < x.sent_qty - 0.0005) then 'closed'
           else 'partially_returned' end
   where dc.id = k.delivery_challan_id;

  -- The bill, then the receipt (payables ↔ dc_receipts point at each other).
  if k.payable_id is not null then
    update public.dc_receipts set payable_id = null where id = p_receipt_id;
    delete from public.payables where id = k.payable_id;
  end if;
  delete from public.payables where dc_receipt_id = p_receipt_id and status = 'draft';
  delete from public.dc_receipts where id = p_receipt_id;

  update public.process_orders po
     set status = case when exists (select 1 from public.dc_receipts z where z.process_order_id = po.id)
                       then 'partially_received' else 'in_process' end
   where po.id = o.id and po.status in ('partially_received', 'received');
  return k.code;
end;
$function$;
revoke all on function public.processing_receipt_delete(uuid) from public, anon;
grant execute on function public.processing_receipt_delete(uuid) to authenticated;
