-- 0866 · CLOSE A PROCESSING DELIVERY (user 2026-11-17, "continue to build next step"; plan
-- doc/process/processing-delivery-plan.md — the open item "nothing closes a non-knitting order").
--
-- A dyeing / finishing delivery ends when the fabric is back — or when the operator says the rest is not
-- coming. `processing_order_close(order, reason)`, the knitting close's shape (0830 / 0837, always direct):
--   * the BALANCE AT THE PROCESSOR = Σ (sent − returned − written off) on the order's dispatched DC lines;
--   * it is WRITTEN OFF: an `adjust_out` from the unit's Processing store, line by line, in the line's lot,
--     owned by the line's RE (`knit_line_owner`, 0865) — the stage follows the lot (0864); the DC line's
--     shortage_qty / shortage_reason record it;
--   * every DC of the order closes, and the order reads `closed`;
--   * a balance needs a REASON; a fully received order closes without one;
--   * refused while a DC of the order is still a draft (dispatch or delete it first).
-- No MD step: as for knitting since 0837, the loss is visible on Processing Analysis, red past the allowed.

create or replace function public.processing_order_close(p_order_id uuid, p_reason text)
returns numeric   -- kg written off
language plpgsql
security definer
set search_path = ''
as $function$
declare
  o       record;
  l       record;
  v_proc  uuid;
  v_rem   numeric;
  v_total numeric := 0;
  v_re    uuid;
  v_iwo   uuid;
  v_reason text := nullif(upper(btrim(coalesce(p_reason, ''))), '');
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to close a processing delivery' using errcode = '42501';
  end if;
  select * into o from public.process_orders where id = p_order_id for update;
  if o.id is null or o.process_type = 'knitting' or not public.is_current_location(o.location_id) then
    raise exception 'Processing delivery not found in your unit' using errcode = 'P0002';
  end if;
  if o.status not in ('in_process', 'partially_received', 'received') then
    raise exception 'Delivery % is %: only one that has gone out can be closed', coalesce(o.code, ''), o.status using errcode = 'P0001';
  end if;
  if exists (select 1 from public.delivery_challans d join public.dc_line_items x on x.delivery_challan_id = d.id
              join public.process_order_lines pol on pol.id = x.process_order_line_id
             where pol.process_order_id = o.id and d.status = 'draft') then
    raise exception 'A DC of % is still a draft — dispatch or delete it first', coalesce(o.code, 'this delivery') using errcode = 'P0001';
  end if;
  select id into v_proc from public.stores where location_id = o.location_id and store_type = 'processing' and is_active order by code limit 1;

  for l in
    select x.*
      from public.dc_line_items x
      join public.delivery_challans d on d.id = x.delivery_challan_id
      join public.process_order_lines pol on pol.id = x.process_order_line_id
     where pol.process_order_id = o.id and d.status in ('issued', 'partially_returned')
     for update of x
  loop
    v_rem := round(l.sent_qty - coalesce(l.returned_qty, 0) - coalesce(l.shortage_qty, 0), 3);
    continue when v_rem <= 0.0005;
    if v_reason is null then
      raise exception '% kg is still at the processor — say why it is written off', round(v_rem, 3) using errcode = 'P0001';
    end if;
    select x.garment_order_id, x.iwo_id into v_re, v_iwo from public.knit_line_owner(l.process_order_line_id) x;
    update public.dc_line_items set shortage_qty = coalesce(shortage_qty, 0) + v_rem, shortage_reason = v_reason where id = l.id;
    insert into public.stock_ledger
      (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id,
       note, lot_no, garment_order_id, iwo_id)
    values (v_proc, null, l.item_id, 'adjust_out', v_rem, current_date, o.location_id, 'process_order', o.id,
            'Processing loss written off at close of ' || coalesce(o.code, '') || ': ' || v_reason,
            nullif(upper(btrim(coalesce(l.lot_no, ''))), ''), v_re, v_iwo);
    v_total := v_total + v_rem;
  end loop;

  update public.delivery_challans dc
     set status = 'closed'
   where dc.id in (select x.delivery_challan_id from public.dc_line_items x
                     join public.process_order_lines pol on pol.id = x.process_order_line_id
                    where pol.process_order_id = o.id)
     and dc.status in ('issued', 'partially_returned');
  update public.process_orders set status = 'closed' where id = o.id;
  return round(v_total, 3);
end;
$function$;
revoke all on function public.processing_order_close(uuid, text) from public, anon;
grant execute on function public.processing_order_close(uuid, text) to authenticated;
comment on function public.processing_order_close(uuid, text) is
  'Close a processing delivery (0866): the balance still at the processor is written off (adjust_out from Processing, per line lot and RE owner, reason on the DC line); its DCs and the order close.';
