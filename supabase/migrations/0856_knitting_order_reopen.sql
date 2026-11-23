-- 0856 · REOPEN A CLOSED KNITTING ORDER (user 2026-11-17: "add the Reopen action for closed
-- knitting orders", after PRC-0007 on KO/26-27/0001 had to be deleted by hand — a receipt on a
-- closed order is refused by knitting_receipt_delete (0839), and nothing could open the order).
--
-- A CLOSE (knitting_close_write_off) writes four things; a reopen takes back exactly those:
--   stock  → its adjust_out from the Processing store ("Knitting loss written off …") comes back
--            as adjust_in, same store · bin · item · lot · owner — the yarn is at the knitter again;
--   DC     → each written_off row's kg comes off its DC line's shortage_qty, and the DC status is
--            recomputed (issued / partially_returned / closed);
--   rows   → the order-level written_off rows in knitting_receipt_yarns go;
--   order  → partially_received when a receipt exists, else in_process; close_reason and
--            close_loss_pct cleared. Receipts are NOT touched — they stay posted and deletable.
--
-- THE REVERSAL IS BY NET, NOT ROW BY ROW. Once an order can be reopened and closed again, its
-- ledger holds every write-off it ever had (ledger rows are never deleted). 0849's delete prelude
-- mirrored EVERY "Knitting loss written off%" row, so a close → reopen → close → delete would
-- have put the first write-off back twice. knitting_order_reverse_close mirrors only what is
-- still out: Σ write-off adjust_out − Σ adjust_in already posted against the order, per
-- store · bin · item · lot · owner (the only adjust_in rows ever written with reference_type
-- 'process_order' are these reversals — 0849's and the hand-run of 2026-11-17).
--
-- knitting_order_delete is RE-CREATED FROM ITS LIVE BODY (read from pg_proc 2026-11-17, = 0849);
-- the only change is its close-reversal block, which now calls the helper — one implementation.

-- 1. The reversal, shared by Reopen and Delete. Internal: no permission or unit checks here —
--    both callers make their own, and authenticated cannot call it.
create or replace function public.knitting_order_reverse_close(p_order_id uuid, p_note text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o record;
  r record;
begin
  select * into o from public.process_orders where id = p_order_id for update;

  for r in
    select store_id, bin_id, item_id, lot_no, location_id, garment_order_id, iwo_id,
           sum(case when movement_type = 'adjust_out' then quantity else -quantity end) as q
      from public.stock_ledger
     where reference_type = 'process_order' and reference_id = o.id
       and ((movement_type = 'adjust_out' and note like 'Knitting loss written off%')
            or movement_type = 'adjust_in')
     group by store_id, bin_id, item_id, lot_no, location_id, garment_order_id, iwo_id
  loop
    continue when r.q <= 0.0005;
    insert into public.stock_ledger
      (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id,
       note, lot_no, garment_order_id, iwo_id)
    values (r.store_id, r.bin_id, r.item_id, 'adjust_in', r.q, current_date, r.location_id, 'process_order', o.id,
            p_note, r.lot_no, r.garment_order_id, r.iwo_id);
  end loop;

  for r in
    select dc_line_id, sum(qty_kg) as q from public.knitting_receipt_yarns
     where process_order_id = o.id and kind = 'written_off' and receipt_id is null and dc_line_id is not null
     group by 1
  loop
    update public.dc_line_items
       set shortage_qty = greatest(coalesce(shortage_qty, 0) - r.q, 0),
           shortage_reason = case when coalesce(shortage_qty, 0) - r.q > 0.0005 then shortage_reason end
     where id = r.dc_line_id;
  end loop;
  delete from public.knitting_receipt_yarns where process_order_id = o.id and kind = 'written_off' and receipt_id is null;

  update public.delivery_challans dc
     set status = case
           when not exists (select 1 from public.dc_line_items x where x.delivery_challan_id = dc.id
                             and coalesce(x.returned_qty, 0) + coalesce(x.shortage_qty, 0) > 0.0005) then 'issued'
           when not exists (select 1 from public.dc_line_items x where x.delivery_challan_id = dc.id
                             and coalesce(x.returned_qty, 0) + coalesce(x.shortage_qty, 0) < x.sent_qty - 0.0005) then 'closed'
           else 'partially_returned' end
   where dc.id in (select x.delivery_challan_id from public.dc_line_items x
                     join public.process_order_lines pol on pol.id = x.process_order_line_id
                    where pol.process_order_id = o.id)
     and dc.status in ('issued', 'partially_returned', 'closed');

  update public.process_orders
     set status = case when exists (select 1 from public.knitting_receipts k where k.process_order_id = o.id)
                       then 'partially_received' else 'in_process' end,
         close_pending = false,
         close_reason = null,
         close_loss_pct = null
   where id = o.id;
end;
$function$;
revoke all on function public.knitting_order_reverse_close(uuid, text) from public, anon, authenticated;

-- 2. Reopen — the operator's action. stores:edit, the same right that closes.
create or replace function public.knitting_order_reopen(p_order_id uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o record;
  v_reason text := nullif(upper(btrim(coalesce(p_reason, ''))), '');
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to reopen a knitting order' using errcode = '42501';
  end if;
  select * into o from public.process_orders where id = p_order_id for update;
  if not found or o.process_type <> 'knitting' or not public.is_current_location(o.location_id) then
    raise exception 'Knitting order not found in your unit' using errcode = 'P0002';
  end if;
  if o.status <> 'closed' then
    raise exception 'Knitting order % is %, not closed — only a closed order is reopened', coalesce(o.code, ''), o.status
      using errcode = 'P0001';
  end if;
  if v_reason is null then
    raise exception 'Say why the knitting order is reopened' using errcode = 'P0001';
  end if;
  perform public.knitting_order_reverse_close(o.id, 'Knitting order ' || coalesce(o.code, '') || ' reopened — write-off reversed: ' || v_reason);
  select * into o from public.process_orders where id = p_order_id;
  return o.status;
end;
$function$;
revoke all on function public.knitting_order_reopen(uuid, text) from public, anon;
grant execute on function public.knitting_order_reopen(uuid, text) to authenticated;
comment on function public.knitting_order_reopen(uuid, text) is
  'Reopen a closed Knitting Order (0856): the close''s write-off is reversed by net (stock, DC shortage, written_off rows) and the order returns to In Process / Partly Received. Receipts are untouched.';

-- 3. Delete — live body (= 0849); the close-reversal block now calls the helper.
create or replace function public.knitting_order_delete(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o record;
  r record;
  v_dcs uuid[];
  v_dc uuid;
  v_grns uuid[];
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
  if exists (select 1 from public.knitting_receipt_yarns where process_order_id = o.id and kind = 'transferred') then
    raise exception 'Yarn on % was moved to another knitting order at the knitter — that move cannot be reversed, so the order cannot be deleted',
      coalesce(o.code, 'this order') using errcode = 'P0001';
  end if;
  if exists (select 1 from public.dc_line_items x
               join public.delivery_challans d on d.id = x.delivery_challan_id
               join public.process_order_lines pol on pol.id = x.process_order_line_id
              where pol.process_order_id = o.id and d.knit_transfer_from is not null and d.status <> 'cancelled') then
    raise exception '% holds yarn moved to it from another knitting order — that move cannot be reversed, so the order cannot be deleted',
      coalesce(o.code, 'This order') using errcode = 'P0001';
  end if;
  if o.status in ('closed', 'received') or coalesce(o.close_pending, false) then
    perform public.knitting_order_reverse_close(o.id, 'Knitting order ' || coalesce(o.code, '') || ' deleted — write-off reversed');
  end if;
  select array_agg(distinct grn_id) filter (where grn_id is not null) into v_grns
    from public.knitting_receipts where process_order_id = o.id;
  for r in select id from public.knitting_receipts where process_order_id = o.id order by created_at desc loop
    perform public.knitting_receipt_delete(r.id);
  end loop;
  if v_grns is not null then
    delete from public.knitting_grns g
     where g.id = any (v_grns) and not exists (select 1 from public.knitting_receipts k where k.grn_id = g.id);
  end if;
  select * into o from public.process_orders where id = p_order_id;
  if o.status in ('in_process', 'partially_received') then
    for v_dc in
      select distinct x.delivery_challan_id
        from public.dc_line_items x
        join public.process_order_lines pol on pol.id = x.process_order_line_id
        join public.delivery_challans d on d.id = x.delivery_challan_id
       where pol.process_order_id = o.id and d.status = 'issued'
    loop
      perform public.knitting_dc_undo(v_dc);
    end loop;
    select * into o from public.process_orders where id = p_order_id;
  end if;
  select array_agg(distinct x.delivery_challan_id) into v_dcs
    from public.dc_line_items x join public.process_order_lines pol on pol.id = x.process_order_line_id
   where pol.process_order_id = o.id;
  if v_dcs is not null then
    if exists (select 1 from public.delivery_challans where id = any (v_dcs) and status not in ('draft', 'cancelled')) then
      raise exception 'A yarn DC on % could not be taken back — undo it from the order first', coalesce(o.code, 'this order') using errcode = 'P0001';
    end if;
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
