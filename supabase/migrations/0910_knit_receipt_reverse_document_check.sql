-- 0910 — knitting_receipt_reverse: a document-based downstream test for fabric (QA 2026-11-19, #6)
--        and the right sentence for a Yarn Return (#7).
--
-- REBASED ON THE LIVE BODY (pg_get_functiondef, 2026-11-19, after 0892 + 0896). Only two blocks
-- change; every other line is the live function verbatim. Future re-creates patch THIS body.
--
-- #6 THE TEST WAS A BALANCE, NOT A DOCUMENT. A posted receipt was reversed whenever its
--    store · bin · item · lot still held at least the receipt's kg. A fabric lot is the receipt's own
--    (the GRN number, unless the keeper typed one), so when part of it left on a Processing DC and
--    the same lot was later topped up by another posting, the balance still "covered" the receipt —
--    the reversal went through and the Processing DC was left carrying fabric that no longer had a
--    receipt. Now, for a FABRIC receipt, ANY live DC that took that lot out of that store/bin after
--    the receipt was posted refuses the reversal, whatever the balance says. stock_outflow_docs
--    already ignores undone DCs (an undo deletes the delivery_challans row) and cancelled ones.
--
--    NOT for a Yarn Return: returned yarn goes back into the yarn's PURCHASE lot, which is shared
--    with every other bag of that lot in the store — a later yarn DC of the same lot is normally
--    older stock, so a document test would refuse correct deletes. A Yarn Return keeps the
--    balance test (it still refuses when the store no longer holds the kg).
--
-- #7 A Yarn Return was refused with the FABRIC sentence ("Knitting GRN … Greige fabric issued on
--    Processing DC …"). The refusal now names what it is: a Yarn Return and the yarn DC that took
--    the returned yarn out.

create or replace function public.knitting_receipt_reverse(p_receipt_id uuid, p_action text)
 returns void
 language plpgsql
 set search_path to 'public'
as $function$
declare
  k  record;
  o  record;
  r  record;
  v_have numeric;
  v_by text;
  v_vrs uuid[];
  v_edit boolean := (p_action = 'edit');
  v_verb text := case when p_action = 'edit' then 'edit' else 'delete' end;
begin
  if p_action is null or p_action not in ('delete', 'edit') then
    raise exception 'knitting_receipt_reverse: unknown action %', p_action using errcode = '22023';
  end if;
  select * into k from public.knitting_receipts where id = p_receipt_id for update;
  if not found then
    raise exception 'Receipt not found' using errcode = 'P0002';
  end if;
  select * into o from public.process_orders where id = k.process_order_id for update;
  if not public.is_current_location(k.location_id) then
    raise exception 'A receipt is % in the unit that posted it — switch unit in the top bar',
      case when v_edit then 'edited' else 'deleted' end using errcode = '42501';
  end if;
  if o.status not in ('in_process', 'partially_received') then
    raise exception 'Knitting order % is %: its receipts can no longer be %', coalesce(o.code, ''), o.status,
      case when v_edit then 'edited' else 'deleted' end using errcode = 'P0001';
  end if;
  if k.payable_id is not null and exists (select 1 from public.payables where id = k.payable_id and status <> 'draft') then
    raise exception 'The knitter''s bill for % is no longer a draft in Payables — it cannot be %', coalesce(k.code, 'this receipt'),
      case when v_edit then 'edited' else 'deleted' end using errcode = 'P0001';
  end if;
  if exists (select 1 from public.knitting_receipt_fabrics f join public.payables p on p.id = f.qc_payable_id
              where f.receipt_id = k.id and p.status <> 'draft') then
    raise exception 'The bill raised when QC passed fabric on % is no longer a draft in Payables — it cannot be %', coalesce(k.code, 'this receipt'),
      case when v_edit then 'edited' else 'deleted' end using errcode = 'P0001';
  end if;
  select array_agg(distinct f.vendor_return_id) into v_vrs
    from public.knitting_receipt_fabrics f where f.receipt_id = k.id and f.vendor_return_id is not null;
  if exists (select 1 from public.vendor_returns vr where vr.id = any(coalesce(v_vrs, '{}')) and vr.status <> 'draft') then
    raise exception 'Fabric that failed QC on % has already gone back on Rejection/Replacement DC % — it cannot be %',
      coalesce(k.code, 'this receipt'),
      (select string_agg(coalesce(code, '—'), ', ') from public.vendor_returns where id = any(v_vrs) and status <> 'draft'),
      case when v_edit then 'edited' else 'deleted' end
      using errcode = 'P0001';
  end if;
  if exists (select 1 from public.vendor_returns vr join public.finance_notes n on n.id = vr.debit_note_id
              where vr.id = any(coalesce(v_vrs, '{}')) and n.status <> 'draft') then
    raise exception 'The debit note raised for fabric that failed QC on % is no longer a draft — it cannot be %', coalesce(k.code, 'this receipt'),
      case when v_edit then 'edited' else 'deleted' end using errcode = 'P0001';
  end if;

  for r in
    select store_id, bin_id, item_id, lot_no, location_id, garment_order_id, iwo_id, finishing_dia, knitting_dia, max(rate) as rate,
           sum(case when movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in') then quantity else -quantity end) as q
      from public.stock_ledger
     where reference_type = 'knitting_receipt' and reference_id = p_receipt_id
     group by store_id, bin_id, item_id, lot_no, location_id, garment_order_id, iwo_id, finishing_dia, knitting_dia
     order by 11 desc
  loop
    if r.q > 0.0005 then
      -- 0910 (#6): a FABRIC lot is the receipt's own — a live DC that took it out after the receipt
      -- refuses the reversal whatever the balance says (a later top-up of the lot no longer hides it).
      if k.kind = 'fabric' then
        v_by := public.stock_outflow_docs(r.store_id, r.bin_id, r.item_id, r.lot_no, k.created_at);
        if v_by is not null then
          raise exception 'Cannot % Knitting GRN %. Greige fabric (lot %) issued on Processing DC % — delete that delivery first',
            v_verb, coalesce(k.code, ''), coalesce(r.lot_no, '—'), v_by using errcode = 'P0001';
        end if;
      end if;
      select coalesce(sum(case when movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in') then quantity else -quantity end), 0)
        into v_have
        from public.stock_ledger
       where store_id = r.store_id and item_id = r.item_id
         and bin_id is not distinct from r.bin_id and lot_no is not distinct from r.lot_no;
      if v_have < r.q - 0.0005 then
        -- 0910 (#7): say which document it is. A Yarn Return's yarn went out on a yarn DC, never as greige fabric.
        if k.kind <> 'fabric' then
          v_by := public.stock_outflow_docs(r.store_id, r.bin_id, r.item_id, r.lot_no, k.created_at);
          raise exception 'Cannot % Yarn Return %: the returned yarn (lot %) has since left the store (% kg left of %)%',
            v_verb, coalesce(k.code, ''), coalesce(r.lot_no, '—'), round(v_have, 3), round(r.q, 3),
            case when v_by is not null then ', on DC ' || v_by || ' — undo that DC first' else ' — undo the issue or transfer first' end
            using errcode = 'P0001';
        end if;
        raise exception 'Lot % from % has already been issued or moved (% kg left of %) — it cannot be %',
          coalesce(r.lot_no, '—'), coalesce(k.code, 'this receipt'), round(v_have, 3), round(r.q, 3),
          case when v_edit then 'edited' else 'deleted' end using errcode = 'P0001';
      end if;
      insert into public.stock_ledger
        (store_id, bin_id, item_id, movement_type, quantity, txn_date, rate, location_id, reference_type, reference_id,
         note, lot_no, garment_order_id, iwo_id, finishing_dia, knitting_dia)
      values
        (r.store_id, r.bin_id, r.item_id, 'adjust_out', r.q, current_date, r.rate, r.location_id, 'knitting_receipt', p_receipt_id,
         'Receipt ' || coalesce(k.code, '') || case when v_edit then ' edited' else ' deleted' end,
         r.lot_no, r.garment_order_id, r.iwo_id, r.finishing_dia, r.knitting_dia);
    elsif r.q < -0.0005 then
      insert into public.stock_ledger
        (store_id, bin_id, item_id, movement_type, quantity, txn_date, rate, location_id, reference_type, reference_id,
         note, lot_no, garment_order_id, iwo_id, finishing_dia, knitting_dia)
      values
        (r.store_id, r.bin_id, r.item_id, 'adjust_in', -r.q, current_date, r.rate, r.location_id, 'knitting_receipt', p_receipt_id,
         'Receipt ' || coalesce(k.code, '') || case when v_edit then ' edited' else ' deleted' end || ' — yarn back at the knitter',
         r.lot_no, r.garment_order_id, r.iwo_id, r.finishing_dia, r.knitting_dia);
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

  delete from public.vendor_return_lines
   where knitting_receipt_fabric_id in (select id from public.knitting_receipt_fabrics where receipt_id = k.id);
  for r in select vr.id, vr.debit_note_id from public.vendor_returns vr
            where vr.id = any(coalesce(v_vrs, '{}')) and vr.status = 'draft'
              and not exists (select 1 from public.vendor_return_lines x where x.vendor_return_id = vr.id) loop
    delete from public.vendor_returns where id = r.id;
    if r.debit_note_id is not null then
      delete from public.finance_notes where id = r.debit_note_id and status = 'draft';
    end if;
  end loop;
  delete from public.payables
   where id in (select qc_payable_id from public.knitting_receipt_fabrics where receipt_id = k.id and qc_payable_id is not null)
     and status = 'draft';

  delete from public.knitting_receipts where id = p_receipt_id;
  if k.payable_id is not null then
    delete from public.payables where id = k.payable_id;
  end if;

  if not exists (select 1 from public.knitting_receipts where process_order_id = o.id) then
    update public.process_orders set status = 'in_process' where id = o.id and status = 'partially_received';
  end if;
end;
$function$;

-- Internal: no permission check of its own, so no client role may call it (as 0892).
revoke all on function public.knitting_receipt_reverse(uuid, text) from public, anon, authenticated;
