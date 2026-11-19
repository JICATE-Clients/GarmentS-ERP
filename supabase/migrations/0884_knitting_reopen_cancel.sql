-- 0884 · KNITTING — YARN RETURN SHRINKS THE KO, CANCEL WHEN PARTLY RECEIVED
-- (client spec 2026-11-19 "Yarn Return Re-Issuance / KO Cancellation"; decisions D1 + D3 by the
-- user the same day, doc/process/knitting-reopen-plan.md).
--
-- SPLIT 2026-11-19: the Fabric Receipt EDIT half (sections 3-6 of the original draft) moved to
-- 0892_knitting_receipt_edit.sql, because it is built on peer migration 0882 (QC / split bins),
-- which had not landed. This half reads nothing 0882 adds: the cancel's pending-QC refusal looks
-- for knitting_receipt_fabrics.qc_status at run time and stands down while the column is absent.
-- Both bodies re-created from LIVE (pg_get_functiondef, 2026-11-19; process_dc_dispatch verified
-- unchanged by 0886 right before applying).
--
-- 1. process_dc_dispatch — REVERSES 0848 (D1: "a return shrinks its KO").
--    0848 made yarn the knitter returned (or moved onto another KO, kind 'transferred') owed AGAIN
--    while the KO is open, by netting it out of the send cap. The client now wants the opposite: a
--    posted Yarn Return lowers that KO's placed kg (app side, the placed-kg rule) and the RE's
--    To Program balance rises — the old KO no longer owes that yarn. So the four 0848 lines are
--    removed and the cap is again simply  line sent_qty − Σ sent on other dispatched DCs. Nothing
--    else in the body changes.
--
-- 2. knitting_order_cancel — "Cancel = stop + release", allowed when PARTLY RECEIVED (D3).
--    * Receipts no longer refuse a cancel. The fabric received is kept (stock, payable, history).
--    * REFUSED while yarn is still at the knitter — sent − used − returned − moved − written off
--      > 0.0005 kg, read through knitting_order_balance() (the same number Close asks a reason
--      for), with the sentence:
--        "<kg> kg of yarn is still at the knitter on <KO> — post a Yarn Return first, then cancel"
--      Only tested once anything came back; an order with nothing back keeps today's path.
--      Also refused while a fabric line is pending QC (0882's rule for Close, same reason).
--    * Draft yarn DCs → cancelled (as before).
--    * Sent yarn DCs are undone through knitting_dc_undo ONLY when nothing came back on the order
--      (today's path, yarn goes back to the store). Once fabric / a return / a move exists, a sent
--      DC is history and stays as it is — its balance is zero by the test above.
--    * Every other refusal is kept: permission, reason, unit, close pending, status, a DC that also
--      carries another KO's yarn (for any DC this cancel would touch).
--    * status cancelled + reason, as before.
--

-- ───────────────────────────────────────────────────────────── 1. process_dc_dispatch
create or replace function public.process_dc_dispatch(p_dc_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  d record;
  o record;
  lo record;
  l record;
  v_proc uuid;
  v_ordered numeric;
  v_sent numeric;
  v_n integer := 0;
  v_lot text;
  v_have numeric;
  v_re uuid;
  v_iwo uuid;
  v_orders uuid[] := '{}';
begin
  select * into d from public.delivery_challans where id = p_dc_id for update;
  if not found or d.dc_kind <> 'process' then
    raise exception 'Process DC not found' using errcode = 'P0002';
  end if;
  if not (public.has_permission('stores', 'edit') or public.has_permission('materials_purchase', 'edit')) then
    raise exception 'You do not have permission to dispatch a Process DC' using errcode = '42501';
  end if;
  if not public.is_current_location(d.location_id) then
    raise exception 'A Process DC is dispatched by the unit it was raised in — switch unit in the top bar' using errcode = '42501';
  end if;
  if d.status <> 'draft' then
    raise exception 'This DC has already been dispatched' using errcode = 'P0001';
  end if;
  if d.process_order_id is null then
    raise exception 'A Process DC goes out against a Process Order — pick one' using errcode = 'P0001';
  end if;
  select * into o from public.process_orders where id = d.process_order_id for update;
  if o.vendor_id is distinct from d.vendor_id then
    raise exception 'The DC must go to the Process Order''s vendor' using errcode = 'P0001';
  end if;

  select id into v_proc from public.stores
   where location_id = d.location_id and store_type = 'processing' and is_active order by code limit 1;
  if v_proc is null then
    raise exception 'This unit has no Processing store — set one up under Stores first' using errcode = 'P0001';
  end if;

  for l in select * from public.dc_line_items where delivery_challan_id = p_dc_id order by sort_order loop
    if l.item_id is null or coalesce(l.sent_qty, 0) <= 0 then
      raise exception 'Every line needs an item and a qty' using errcode = 'P0001';
    end if;
    if l.process_order_line_id is null then
      raise exception '%: not a line of the Process Order', coalesce(l.description, 'A line') using errcode = 'P0001';
    end if;

    select po.* into lo
      from public.process_order_lines pol join public.process_orders po on po.id = pol.process_order_id
     where pol.id = l.process_order_line_id;
    if lo.id is null then
      raise exception '%: not a line of the Process Order', coalesce(l.description, 'A line') using errcode = 'P0001';
    end if;
    if lo.id <> o.id then
      if o.process_type <> 'knitting' or lo.process_type <> 'knitting' then
        raise exception '%: only Knitting Orders can share one DC — this line is on %', coalesce(l.description, 'A line'), coalesce(lo.code, 'another order')
          using errcode = 'P0001';
      end if;
      if lo.vendor_id is distinct from d.vendor_id or lo.location_id is distinct from d.location_id then
        raise exception '%: % goes to another knitter or unit — one DC goes to one knitter', coalesce(l.description, 'A line'), coalesce(lo.code, 'That order')
          using errcode = 'P0001';
      end if;
    end if;
    if not (lo.id = any (v_orders)) then
      perform 1 from public.process_orders where id = lo.id for update;
      if lo.status not in ('issued', 'in_process', 'partially_received') then
        raise exception 'Process Order % is %, not open for dispatch — issue it first', coalesce(lo.code, ''), lo.status
          using errcode = 'P0001';
      end if;
      if coalesce(lo.close_pending, false) then
        raise exception 'Knitting Order % is waiting for the MD to approve its close — nothing more can be sent', coalesce(lo.code, '')
          using errcode = 'P0001';
      end if;
      v_orders := v_orders || lo.id;
    end if;
    select x.garment_order_id, x.iwo_id into v_re, v_iwo from public.knit_line_owner(l.process_order_line_id) x;

    select sent_qty into v_ordered from public.process_order_lines where id = l.process_order_line_id;
    select coalesce(sum(x.sent_qty), 0) into v_sent
      from public.dc_line_items x
      join public.delivery_challans y on y.id = x.delivery_challan_id
     where x.process_order_line_id = l.process_order_line_id
       and y.id <> p_dc_id
       and y.status not in ('draft', 'cancelled');
    -- 0884 (D1, client 2026-11-19): yarn returned or moved off this KO is NOT owed again — the
    -- return shrinks the KO instead (reverses 0848's netting).
    if l.sent_qty > v_ordered - v_sent + 0.0005 then
      raise exception '%: only % is left to send on %', coalesce(l.description, 'A line'), v_ordered - v_sent, coalesce(lo.code, 'the Process Order')
        using errcode = 'P0001';
    end if;
    if l.from_store_id is null or not exists (
      select 1 from public.stores s where s.id = l.from_store_id and s.location_id = d.location_id and s.store_type not in ('transit', 'processing')) then
      raise exception '%: pick a store of this unit to send from', coalesce(l.description, 'A line') using errcode = 'P0001';
    end if;

    v_lot := nullif(upper(btrim(coalesce(l.lot_no, ''))), '');
    if v_lot is not null then
      select coalesce(sum(b.quantity), 0) into v_have
        from public.stock_lot_balances b
       where b.store_id = l.from_store_id
         and b.bin_id is not distinct from l.bin_id
         and b.item_id = l.item_id
         and b.lot_no = v_lot;
      if l.sent_qty > v_have + 0.0005 then
        raise exception '%: lot % holds only % here', coalesce(l.description, 'A line'), v_lot, round(v_have, 3)
          using errcode = 'P0001';
      end if;
    elsif l.bin_id is not null then
      select coalesce(sum(b.quantity), 0) into v_have
        from public.stock_bin_balances b
       where b.store_id = l.from_store_id and b.bin_id = l.bin_id and b.item_id = l.item_id;
      if l.sent_qty > v_have + 0.0005 then
        raise exception '%: that bin holds only % here', coalesce(l.description, 'A line'), round(v_have, 3)
          using errcode = 'P0001';
      end if;
    end if;

    insert into public.stock_ledger
      (store_id, bin_id, item_id, movement_type, quantity, counterparty_store_id, txn_date, location_id,
       reference_type, reference_id, note, lot_no, garment_order_id, iwo_id)
    values
      (l.from_store_id, l.bin_id, l.item_id, 'transfer_out', l.sent_qty, v_proc, d.dc_date, d.location_id,
       'delivery_challan', p_dc_id, 'Sent for ' || coalesce(lo.process_type, 'processing') || ' on ' || coalesce(d.code, '')
         || case when lo.id <> o.id then ' (' || coalesce(lo.code, '') || ')' else '' end, v_lot, v_re, v_iwo),
      (v_proc, null, l.item_id, 'transfer_in', l.sent_qty, l.from_store_id, d.dc_date, d.location_id,
       'delivery_challan', p_dc_id, 'At processor on ' || coalesce(d.code, '')
         || case when lo.id <> o.id then ' (' || coalesce(lo.code, '') || ')' else '' end, v_lot, v_re, v_iwo);
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then
    raise exception 'A Process DC needs at least one line' using errcode = 'P0001';
  end if;

  update public.delivery_challans
     set status = 'issued', dispatched_at = now(), dispatched_by = auth.uid(), stock_posted_at = now()
   where id = p_dc_id;
  update public.process_orders set status = 'in_process' where id = any (v_orders) and status = 'issued';
end;
$function$;

-- ───────────────────────────────────────────────────────────── 2. knitting_order_cancel
create or replace function public.knitting_order_cancel(p_order_id uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o record;
  v_dc record;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_back boolean;
  v_at_knitter numeric;
  v_pending boolean;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to cancel a knitting order' using errcode = '42501';
  end if;
  if v_reason is null then
    raise exception 'Say why the knitting order is cancelled' using errcode = '22023';
  end if;

  select * into o from public.process_orders where id = p_order_id for update;
  if not found or o.process_type <> 'knitting' then
    raise exception 'Knitting order not found' using errcode = 'P0002';
  end if;
  if not public.is_current_location(o.location_id) then
    raise exception 'A knitting order is cancelled in its own unit — switch unit in the top bar' using errcode = '42501';
  end if;
  if coalesce(o.close_pending, false) then
    raise exception '% is waiting for the MD to close it — it cannot be cancelled', coalesce(o.code, 'This order') using errcode = 'P0001';
  end if;
  if o.status not in ('draft', 'issued', 'in_process', 'partially_received') then
    raise exception '% is % — only an open order can be cancelled', coalesce(o.code, 'This order'), o.status using errcode = 'P0001';
  end if;

  -- 0884 (D3): anything back on this order — fabric, a yarn return, a move to another KO — and the
  -- order is cancelled as it stands; it is refused only while yarn is still at the knitter.
  v_back := exists (select 1 from public.knitting_receipts k where k.process_order_id = o.id)
         or exists (select 1 from public.knitting_receipt_yarns y where y.process_order_id = o.id);
  if v_back then
    -- 0882's rule for Close, for the same reason: a pending line's fate decides the balance.
    -- Read dynamically so this stands before 0882 adds the column (it is a no-op until then).
    v_pending := false;
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'knitting_receipt_fabrics' and column_name = 'qc_status') then
      execute 'select exists (select 1 from public.knitting_receipt_fabrics f join public.knitting_receipts k on k.id = f.receipt_id
                               where k.process_order_id = $1 and f.qc_status = ''pending'')'
         into v_pending using o.id;
    end if;
    if v_pending then
      raise exception 'Fabric on % is still waiting for QC — pass or fail it first, then cancel', coalesce(o.code, 'this order')
        using errcode = 'P0001';
    end if;
    select b.balance_kg into v_at_knitter from public.knitting_order_balance(o.id) b;
    if coalesce(v_at_knitter, 0) > 0.0005 then
      raise exception '% kg of yarn is still at the knitter on % — post a Yarn Return first, then cancel',
        round(v_at_knitter, 3), coalesce(o.code, 'this order') using errcode = 'P0001';
    end if;
  end if;

  for v_dc in
    select distinct d.id, d.code, d.status
      from public.dc_line_items x
      join public.process_order_lines pol on pol.id = x.process_order_line_id
      join public.delivery_challans d on d.id = x.delivery_challan_id
     where pol.process_order_id = o.id and d.status <> 'cancelled'
  loop
    -- A sent DC on an order that has had anything back is history: its yarn is accounted for.
    continue when v_back and v_dc.status <> 'draft';
    if exists (select 1 from public.dc_line_items x
                where x.delivery_challan_id = v_dc.id
                  and (x.process_order_line_id is null
                       or x.process_order_line_id not in (select id from public.process_order_lines where process_order_id = o.id))) then
      raise exception 'DC % also carries another knitting order''s yarn — undo that DC from its order first', coalesce(v_dc.code, '')
        using errcode = 'P0001';
    end if;
    if v_dc.status = 'issued' then
      perform public.knitting_dc_undo(v_dc.id);
    elsif v_dc.status = 'draft' then
      update public.delivery_challans set status = 'cancelled' where id = v_dc.id;
    else
      raise exception 'DC % is % — it cannot be taken back', coalesce(v_dc.code, ''), v_dc.status using errcode = 'P0001';
    end if;
  end loop;

  update public.process_orders
     set status = 'cancelled',
         cancel_reason = v_reason,
         cancelled_at = now(),
         cancelled_by = auth.uid()
   where id = o.id;
  return o.code;
end;
$function$;

revoke all on function public.knitting_order_cancel(uuid, text) from public, anon;
grant execute on function public.knitting_order_cancel(uuid, text) to authenticated;
