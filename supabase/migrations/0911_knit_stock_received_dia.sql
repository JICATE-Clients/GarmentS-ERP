-- 0911 — knitted fabric goes into stock at the dia RECEIVED, not the dia planned (QA 2026-11-19, #2).
--
-- 0896 stamped stock_ledger.knitting_dia from the Knitting Order line (process_order_knit_fabrics.knit_dia)
-- in all three places knitted fabric enters stock. The receipt line has carried the dia the knitter
-- actually delivered since 0846 (knitting_receipt_fabrics.received_dia — the Fabric Receipt's "Knit Dia"
-- box, pre-filled with the planned dia), so when the knitter delivered 28 against a planned 30 the
-- receipt said 28 and stock, bin stock and every dia-grouped balance said 30.
--
-- The rule, in all three: coalesce(received dia, planned knit dia). A blank received dia (older
-- receipts, an untouched box) keeps today's behaviour. finishing_dia is unchanged — it is the
-- programme's, and nothing on the receipt overrides it.
--
-- REBASED ON THE LIVE BODIES (pg_get_functiondef, 2026-11-19). In each, ONLY the select of v_knit
-- (or the trigger's min(knit_dia)) changes. No backfill: rows already in stock keep the dia they were
-- stamped with — re-stamping a posted ledger row would move stock between dia buckets silently.

-- 1. Passed fabric into its store / bins (knitting_receipt_post, knitting_qc_decide on a pass).
create or replace function public.knitting_fabric_stock_in(p_line uuid, p_store uuid, p_bin uuid, p_bins jsonb, p_date date, p_note text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  l  record;
  k  record;
  o  record;
  v_name text;
  v_re uuid;
  v_iwo uuid;
  v_bins jsonb := coalesce(p_bins, '[]'::jsonb);
  v_sum numeric := 0;
  e  jsonb;
  b  record;
  v_n integer := 0;
  v_fin text;
  v_knit text;
begin
  select * into l from public.knitting_receipt_fabrics where id = p_line;
  select * into k from public.knitting_receipts where id = l.receipt_id;
  select * into o from public.process_orders where id = k.process_order_id;
  select i.name into v_name from public.items i where i.id = l.fabric_item_id;
  select x.garment_order_id, x.iwo_id into v_re, v_iwo from public.knit_fabric_owner(l.knit_fabric_id) x;
  -- 0911: the dia RECEIVED (the receipt line), the planned knit dia only when none was given.
  select nullif(upper(btrim(pf.finished_dia)), ''),
         coalesce(nullif(upper(btrim(l.received_dia)), ''), nullif(upper(btrim(pf.knit_dia)), ''))
    into v_fin, v_knit
    from public.process_order_knit_fabrics pf where pf.id = l.knit_fabric_id;

  if p_store is null or not exists (select 1 from public.stores s where s.id = p_store and s.location_id = k.location_id
                                     and s.store_type not in ('transit', 'processing', 'rejection')) then
    raise exception '%: pick a store of this unit to receive into', v_name using errcode = 'P0001';
  end if;

  if jsonb_typeof(v_bins) <> 'array' then
    raise exception '%: the bin split is not a list', v_name using errcode = 'P0001';
  end if;
  delete from public.knitting_receipt_fabric_bins where receipt_fabric_id = l.id;

  if jsonb_array_length(v_bins) > 0 then
    for e in select * from jsonb_array_elements(v_bins) loop
      if nullif(e->>'bin_id', '') is null then
        raise exception '%: every row of the bin split needs a bin', v_name using errcode = 'P0001';
      end if;
      if coalesce(nullif(e->>'net_kg', '')::numeric, 0) <= 0 then
        raise exception '%: enter the kg going into each bin', v_name using errcode = 'P0001';
      end if;
      if not exists (select 1 from public.bins x where x.id = (e->>'bin_id')::uuid and (x.store_id is null or x.store_id = p_store)) then
        raise exception '%: a bin in the split is not in the chosen store', v_name using errcode = 'P0001';
      end if;
      if exists (select 1 from public.knitting_receipt_fabric_bins where receipt_fabric_id = l.id and bin_id = (e->>'bin_id')::uuid) then
        raise exception '%: the same bin is in the split twice — put its kg on one row', v_name using errcode = 'P0001';
      end if;
      insert into public.knitting_receipt_fabric_bins (receipt_fabric_id, bin_id, rolls, net_kg, sort_order)
      values (l.id, (e->>'bin_id')::uuid, nullif(e->>'rolls', '')::integer, round((e->>'net_kg')::numeric, 3), v_n);
      v_n := v_n + 1;
      v_sum := v_sum + round((e->>'net_kg')::numeric, 3);
    end loop;
    if round(v_sum, 3) <> round(l.net_kg, 3) then
      raise exception '%: the bins hold % kg but the line received is % kg — the split must add up to the line',
        v_name, round(v_sum, 3), round(l.net_kg, 3) using errcode = 'P0001';
    end if;
    for b in select bin_id, net_kg from public.knitting_receipt_fabric_bins where receipt_fabric_id = l.id order by sort_order loop
      insert into public.stock_ledger
        (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id,
         note, lot_no, garment_order_id, iwo_id, finishing_dia, knitting_dia)
      values (p_store, b.bin_id, l.fabric_item_id, 'receipt', b.net_kg, p_date, k.location_id, 'knitting_receipt', k.id,
              p_note, l.lot_no, v_re, v_iwo, v_fin, v_knit);
    end loop;
    update public.knitting_receipt_fabrics set store_id = p_store, bin_id = null where id = l.id;
  else
    if p_bin is not null and not exists (select 1 from public.bins x where x.id = p_bin and (x.store_id is null or x.store_id = p_store)) then
      raise exception '%: that bin is not in the chosen store', v_name using errcode = 'P0001';
    end if;
    insert into public.stock_ledger
      (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id,
       note, lot_no, garment_order_id, iwo_id, finishing_dia, knitting_dia)
    values (p_store, p_bin, l.fabric_item_id, 'receipt', l.net_kg, p_date, k.location_id, 'knitting_receipt', k.id,
            p_note, l.lot_no, v_re, v_iwo, v_fin, v_knit);
    update public.knitting_receipt_fabrics set store_id = p_store, bin_id = p_bin where id = l.id;
  end if;
end;
$function$;

-- 2. Failed fabric into the Rejection store.
create or replace function public.knitting_qc_send_back(p_line uuid, p_action text, p_reason text)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  l  record;
  k  record;
  o  record;
  v_rej uuid;
  v_unit text;
  v_vr uuid;
  v_sort integer;
  v_re uuid;
  v_iwo uuid;
  v_fin text;
  v_knit text;
  v_kind text := case when p_action = 'rejection' then 'rejection' else 'replacement' end;
begin
  select * into l from public.knitting_receipt_fabrics where id = p_line;
  select * into k from public.knitting_receipts where id = l.receipt_id;
  select * into o from public.process_orders where id = k.process_order_id;
  select coalesce(name, code) into v_unit from public.locations where id = k.location_id;
  select id into v_rej from public.stores
   where location_id = k.location_id and store_type = 'rejection' and is_active order by code limit 1;
  if v_rej is null then
    raise exception '% has no Rejection store — set one up under Stores before failing fabric', coalesce(v_unit, 'This unit')
      using errcode = 'P0001';
  end if;
  select x.garment_order_id, x.iwo_id into v_re, v_iwo from public.knit_fabric_owner(l.knit_fabric_id) x;
  -- 0911: the dia RECEIVED, the planned knit dia only when none was given.
  select nullif(upper(btrim(pf.finished_dia)), ''),
         coalesce(nullif(upper(btrim(l.received_dia)), ''), nullif(upper(btrim(pf.knit_dia)), ''))
    into v_fin, v_knit
    from public.process_order_knit_fabrics pf where pf.id = l.knit_fabric_id;

  insert into public.stock_ledger
    (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id,
     note, lot_no, garment_order_id, iwo_id, finishing_dia, knitting_dia)
  values (v_rej, null, l.fabric_item_id, 'receipt', l.net_kg, current_date, k.location_id, 'knitting_receipt', k.id,
          'Knitted fabric failed QC — ' || coalesce(k.code, '') || ' (' || v_kind || ')', l.lot_no, v_re, v_iwo, v_fin, v_knit);

  -- One draft DC per knitter GRN and kind, as grn_qc_decide keeps one per GRN.
  select id into v_vr from public.vendor_returns
   where status = 'draft' and dc_kind = v_kind and store_id = v_rej
     and ((k.grn_id is not null and knitting_grn_id = k.grn_id)
          or (k.grn_id is null and id in (select vendor_return_id from public.knitting_receipt_fabrics
                                          where receipt_id = k.id and vendor_return_id is not null)))
   order by created_at limit 1;
  if v_vr is null then
    insert into public.vendor_returns (store_id, master_vendor_id, knitting_grn_id, reason, return_date, status, notes, dc_kind)
    values (v_rej, o.vendor_id, k.grn_id,
            case when v_kind = 'rejection' then 'Rejected at QC — Knitting GRN ' else 'For replacement (QC) — Knitting GRN ' end
              || coalesce(k.code, ''),
            current_date, 'draft',
            'Knitting order ' || coalesce(o.code, '') || case when v_kind = 'replacement' then ' — the knitter is to re-knit and send it again' else '' end,
            v_kind)
    returning id into v_vr;
  end if;
  select coalesce(max(sort_order), 0) + 1 into v_sort from public.vendor_return_lines where vendor_return_id = v_vr;
  insert into public.vendor_return_lines
    (vendor_return_id, item_id, return_qty, replacement_qty, sort_order, rejection_action, knitting_receipt_fabric_id)
  values (v_vr, l.fabric_item_id, l.net_kg, 0, v_sort, case when v_kind = 'rejection' then 'return' else 'replace' end, l.id);
  update public.knitting_receipt_fabrics set vendor_return_id = v_vr where id = l.id;
  return v_vr;
end;
$function$;

-- 3. The trigger's fallback for a knitting-receipt row inserted without a dia.
create or replace function public.stamp_stock_dia()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_look uuid := case when new.movement_type = 'transfer_in' then coalesce(new.counterparty_store_id, new.store_id) else new.store_id end;
  v_n int;
  v_fin text;
  v_knit text;
begin
  if new.finishing_dia is not null or new.knitting_dia is not null then
    new.finishing_dia := nullif(upper(btrim(new.finishing_dia)), '');
    new.knitting_dia := nullif(upper(btrim(new.knitting_dia)), '');
    return new;
  end if;
  if not public.is_fabric_item(new.item_id) then
    return new;
  end if;

  if new.origin_ledger_id is not null then
    select l.finishing_dia, l.knitting_dia into v_fin, v_knit
      from public.stock_ledger l where l.id = new.origin_ledger_id;
  elsif new.reference_type = 'knitting_receipt' and new.movement_type = 'receipt' and new.reference_id is not null then
    -- 0911: the dia RECEIVED on the receipt line, the planned knit dia only when none was given.
    select count(distinct pf.id), min(upper(btrim(pf.finished_dia))),
           min(coalesce(nullif(upper(btrim(rf.received_dia)), ''), upper(btrim(pf.knit_dia))))
      into v_n, v_fin, v_knit
      from public.knitting_receipt_fabrics rf
      join public.process_order_knit_fabrics pf on pf.id = rf.knit_fabric_id
     where rf.receipt_id = new.reference_id and rf.fabric_item_id = new.item_id
       and (new.lot_no is null or upper(btrim(rf.lot_no)) is not distinct from new.lot_no
            or not exists (select 1 from public.knitting_receipt_fabrics x
                            where x.receipt_id = new.reference_id and x.fabric_item_id = new.item_id
                              and upper(btrim(x.lot_no)) = new.lot_no));
    if v_n <> 1 then v_fin := null; v_knit := null; end if;
  elsif new.reference_type = 'dc_receipt' and new.reference_id is not null then
    select count(distinct (l.finishing_dia, l.knitting_dia)), min(l.finishing_dia), min(l.knitting_dia)
      into v_n, v_fin, v_knit
      from public.dc_receipts r
      join public.stock_ledger l on l.reference_type = 'delivery_challan' and l.reference_id = r.delivery_challan_id
     where r.id = new.reference_id
       and (l.finishing_dia is not null or l.knitting_dia is not null)
       and (new.lot_no is null or l.lot_no is not distinct from new.lot_no);
    if v_n <> 1 then v_fin := null; v_knit := null; end if;
  end if;

  if v_fin is null and v_knit is null and new.lot_no is not null then
    select count(distinct (l.finishing_dia, l.knitting_dia)), min(l.finishing_dia), min(l.knitting_dia)
      into v_n, v_fin, v_knit
      from public.stock_ledger l
     where l.item_id = new.item_id and l.lot_no = new.lot_no and l.store_id = v_look
       and (l.finishing_dia is not null or l.knitting_dia is not null)
       and l.movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in');
    if v_n <> 1 then v_fin := null; v_knit := null; end if;
  end if;

  new.finishing_dia := v_fin;
  new.knitting_dia := v_knit;
  return new;
end;
$function$;
