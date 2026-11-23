-- 0892 · KNITTING — FABRIC RECEIPT EDIT (D2), split out of 0884 on 2026-11-19.
-- REQUIRES 0882 (knitting_receipt_fabrics.qc_status / qc_payable_id / vendor_return_id) and 0884.
-- Section 3 REBASED on the LIVE knitting_receipt_delete after 0896 (pg_get_functiondef,
-- 2026-11-19): identical except the permission check moved to the wrapper and the verb follows
-- p_action. 0896's per-dia grouping (finishing_dia / knitting_dia) is carried. Section 4 is the
-- live knitting_receipt_take_grn (unchanged by 0882 / 0896) + the keep-id/code branch.
-- FUTURE RE-CREATES PATCH knitting_receipt_reverse; knitting_receipt_delete is only a wrapper.
-- Design notes (sections 3-6) as written in the original 0884 draft:
--
-- 3. knitting_receipt_reverse (NEW, internal) + knitting_receipt_delete (thin wrapper).
--    The body of knitting_receipt_delete moves, unchanged except for the verb in its sentences,
--    into knitting_receipt_reverse(p_receipt_id, p_action 'delete' | 'edit'), so Delete and Edit
--    run ONE downstream test (0873's strict LIFO: the lot must still hold all it received, else the
--    Processing DC that drew from it is named). Delete keeps its stores:delete check and its
--    sentences word for word. The core has no permission check of its own and is executable by
--    no client role — only the two SECURITY DEFINER callers reach it.
--    FUTURE RE-CREATES PATCH knitting_receipt_reverse, not knitting_receipt_delete (same pattern
--    as knitting_transfer_at_knitter_core).
--
-- 4. knitting_receipt_take_grn (trigger) — honours two txn GUCs, app.knit_receipt_keep_id /
--    app.knit_receipt_keep_code, so a re-posted receipt is inserted under its OLD id and code.
--    Set only by knitting_receipt_edit, cleared straight after; every other insert is unchanged.
--
-- 5. knitting_receipt_edit(p_receipt_id, p_header, p_fabrics) (NEW) — D2 "a real Edit".
--    RECEIPT-LEVEL, not GRN-level: a knitting_grns header is only a wrapper over one
--    knitting_receipts row per order (0846); stock, yarn draw, DC returned_qty, payable, lot and the
--    LIFO test all live on the receipt, and the list's bin already deletes per receipt. A GRN-level
--    edit would refuse an edit of one order's fabric because a SIBLING order's lot had moved on.
--    One transaction:
--      a) refuse unless the receipt is a Fabric Receipt (a Yarn Return is deleted and re-posted);
--      b) knitting_receipt_reverse(id, 'edit') — the delete test, then the reversal, then the row
--         goes (its fabric/yarn rows cascade, its draft payable is dropped);
--      c) knitting_receipt_post(order, header, fabrics, '[]') — the CURRENT posting rules, gain
--         cap and all — under the SAME id and code (section 4). The lot defaults to the code as
--         before, so an untyped lot stays the same lot. created_at / created_by are put back so
--         the receipt keeps its place in the list.
--      d) In a GRN with OTHER orders' receipts, the shared header (Receipt Date, Knitter DC No /
--         Date, Vehicle No) is NOT taken from p_header — the stored values are kept so every
--         receipt of the GRN still agrees; Notes / Transporter / fabrics are editable. In a GRN of
--         one receipt, the edited header is written back to knitting_grns as well.
--    The ledger keeps the full story under the one reference_id: original posting, the "edited"
--    reversal, the new posting — and a later delete / edit nets them, because the reversal sums
--    by reference_id.
--
-- 6. knitting_receipt_edit_block(p_receipt_id) → text (NEW) — null when the receipt can be edited,
--    else the exact refusal (the reason for a greyed pencil). It RUNS the reversal inside a
--    sub-transaction and always rolls it back, so the test cannot drift from the edit's own.
--    Volatile (call through rpc POST); one receipt per call.

-- ───────────────────────────────────────────────────────────── 3. the reversal, once
-- Body = the LIVE knitting_receipt_delete after 0896 (0873 LIFO + 0882 QC/bins + 0896 per-dia). Only:
--   * the stores:delete permission check moved out to knitting_receipt_delete;
--   * p_action decides the verb in the sentences ('delete' keeps 0873 / 0882's words exactly).
-- THIS FILE REQUIRES 0882 (it reads knitting_receipt_fabrics.qc_payable_id / vendor_return_id).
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
  -- 0882: what a QC decision raised must still be undoable.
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
      select coalesce(sum(case when movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in') then quantity else -quantity end), 0)
        into v_have
        from public.stock_ledger
       where store_id = r.store_id and item_id = r.item_id
         and bin_id is not distinct from r.bin_id and lot_no is not distinct from r.lot_no;
      if v_have < r.q - 0.0005 then
        v_by := public.stock_outflow_docs(r.store_id, r.bin_id, r.item_id, r.lot_no, k.created_at);
        if v_by is not null then
          raise exception 'Cannot % Knitting GRN %. Greige fabric (lot %) issued on Processing DC % — delete that delivery first',
            case when v_edit then 'edit' else 'delete' end,
            coalesce(k.code, ''), coalesce(r.lot_no, '—'), v_by using errcode = 'P0001';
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

  -- 0882: the failed lines' draft DC lines, an emptied draft DC and its draft debit note, and any
  -- draft bill a QC pass raised. (Bins go with the line: on delete cascade.)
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

-- Internal: no permission check of its own, so no client role may call it.
revoke all on function public.knitting_receipt_reverse(uuid, text) from public, anon, authenticated;

create or replace function public.knitting_receipt_delete(p_receipt_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if not public.has_permission('stores', 'delete') then
    raise exception 'You do not have permission to delete a knitting receipt' using errcode = '42501';
  end if;
  perform public.knitting_receipt_reverse(p_receipt_id, 'delete');
end;
$function$;

revoke all on function public.knitting_receipt_delete(uuid) from public, anon;
grant execute on function public.knitting_receipt_delete(uuid) to authenticated;

-- ───────────────────────────────────────────────────────────── 4. keep id + code on a re-post
create or replace function public.knitting_receipt_take_grn()
returns trigger
language plpgsql
set search_path to 'public'
as $function$
declare
  v_grn  uuid := nullif(current_setting('app.knit_grn_id', true), '')::uuid;
  v_code text;
  v_n    integer;
  v_keep_id   uuid := nullif(current_setting('app.knit_receipt_keep_id', true), '')::uuid;
  v_keep_code text := nullif(current_setting('app.knit_receipt_keep_code', true), '');
begin
  -- 0884: knitting_receipt_edit re-posts a receipt under the id and code it already had.
  if v_keep_id is not null then
    new.id := v_keep_id;
    new.code := coalesce(v_keep_code, new.code);
    new.grn_id := v_grn;
    return new;
  end if;
  if v_grn is null or new.code is not null then
    return new;
  end if;
  select code into v_code from public.knitting_grns where id = v_grn;
  new.grn_id := v_grn;
  if coalesce(current_setting('app.knit_grn_multi', true), '') = 'on' then
    select count(*) + 1 into v_n from public.knitting_receipts where grn_id = v_grn;
    new.code := v_code || '/' || v_n;
  else
    new.code := v_code;
  end if;
  return new;
end;
$function$;

-- ───────────────────────────────────────────────────────────── 5. the edit
create or replace function public.knitting_receipt_edit(p_receipt_id uuid, p_header jsonb, p_fabrics jsonb)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  k record;
  v_header jsonb := coalesce(p_header, '{}'::jsonb);
  v_shared boolean := false;
  v_id uuid;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to edit a fabric receipt' using errcode = '42501';
  end if;
  select * into k from public.knitting_receipts where id = p_receipt_id for update;
  if not found then
    raise exception 'Receipt not found' using errcode = 'P0002';
  end if;
  if k.kind <> 'fabric' then
    raise exception '% is a Yarn Return — only a Fabric Receipt can be edited; delete the return and post it again',
      coalesce(k.code, 'This receipt') using errcode = 'P0001';
  end if;
  if jsonb_array_length(coalesce(p_fabrics, '[]'::jsonb)) = 0 then
    raise exception 'Enter the fabric received — to take the whole receipt back, delete it instead' using errcode = 'P0001';
  end if;

  -- One knitter's DC can carry several orders (0846): their receipts share its header, so it stays.
  if k.grn_id is not null then
    v_shared := exists (select 1 from public.knitting_receipts r where r.grn_id = k.grn_id and r.id <> k.id);
  end if;
  if v_shared then
    v_header := v_header || jsonb_build_object(
      'receipt_date', k.receipt_date, 'vendor_dc_no', k.vendor_dc_no,
      'vendor_dc_date', k.vendor_dc_date, 'vehicle_no', k.vehicle_no);
  end if;

  -- The delete's own test and reversal; the row goes, freeing its id and code.
  perform public.knitting_receipt_reverse(k.id, 'edit');

  perform set_config('app.knit_receipt_keep_id', k.id::text, true);
  perform set_config('app.knit_receipt_keep_code', coalesce(k.code, ''), true);
  perform set_config('app.knit_grn_id', coalesce(k.grn_id::text, ''), true);
  perform set_config('app.knit_grn_multi', '', true);
  v_id := public.knitting_receipt_post(k.process_order_id, v_header, p_fabrics, '[]'::jsonb);
  perform set_config('app.knit_receipt_keep_id', '', true);
  perform set_config('app.knit_receipt_keep_code', '', true);
  perform set_config('app.knit_grn_id', '', true);

  if v_id is distinct from k.id then
    raise exception 'The edited receipt was posted under a new id — nothing was saved' using errcode = 'P0001';
  end if;
  update public.knitting_receipts set created_at = k.created_at, created_by = k.created_by where id = k.id;

  if k.grn_id is not null and not v_shared then
    update public.knitting_grns g
       set receipt_date = r.receipt_date, vendor_dc_no = r.vendor_dc_no,
           vendor_dc_date = r.vendor_dc_date, vehicle_no = r.vehicle_no,
           category_id = case when v_header ? 'category_id' then nullif(v_header->>'category_id', '')::uuid else g.category_id end
      from public.knitting_receipts r
     where r.id = k.id and g.id = k.grn_id;
  end if;

  return k.id;
end;
$function$;

revoke all on function public.knitting_receipt_edit(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.knitting_receipt_edit(uuid, jsonb, jsonb) to authenticated;

-- ───────────────────────────────────────────────────────────── 6. why the pencil is greyed
create or replace function public.knitting_receipt_edit_block(p_receipt_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  k record;
begin
  if not public.has_permission('stores', 'edit') then
    return 'You do not have permission to edit a fabric receipt';
  end if;
  select kind, code into k from public.knitting_receipts where id = p_receipt_id;
  if not found then
    return 'Receipt not found';
  end if;
  if k.kind <> 'fabric' then
    return coalesce(k.code, 'This receipt') || ' is a Yarn Return — only a Fabric Receipt can be edited; delete the return and post it again';
  end if;
  -- Run the real reversal and always roll it back: the test cannot drift from the edit's.
  begin
    perform public.knitting_receipt_reverse(p_receipt_id, 'edit');
    raise exception 'probe' using errcode = 'KR000';
  exception
    when sqlstate 'KR000' then
      return null;
    when others then
      return sqlerrm;
  end;
end;
$function$;

revoke all on function public.knitting_receipt_edit_block(uuid) from public, anon;
grant execute on function public.knitting_receipt_edit_block(uuid) to authenticated;
