-- 0881 · KNITTED FABRIC GAIN CAP — "receiving extra weight is a Gain, and only 3 % of it" (client 2026-11-19).
--
-- A knitting programme line (process_order_knit_fabrics, one per fabric × finish dia × form) may
-- receive at most  programmed_kg × (1 + max gain % / 100)  over ALL its posted receipts. 1,000 kg
-- programmed → up to 1,030 kg accepted at the default 3 %; 1,031 kg is refused, here AND on the
-- Fabric Receipt screen (lib/production/knit-gain.ts is the screen's twin of this sentence).
--
-- The % is an app-wide rule an admin sets on Administration ▸ System ▸ Master Rules —
-- `app_rules`, ONE row (the id is the constant true), read through knit_max_gain_pct().
--
-- knitting_receipt_post is re-created from its LIVE body (pg_get_functiondef, 2026-11-19); the
-- only change is the gain check after the fabric line is found. Rows of the same line earlier in
-- the same call are already inserted, so the sum counts them too. Re-create from the live body.

create table if not exists public.app_rules (
  id boolean primary key default true check (id),
  max_fabric_gain_pct numeric(5, 2) not null default 3 check (max_fabric_gain_pct >= 0 and max_fabric_gain_pct <= 100),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
insert into public.app_rules (id) values (true) on conflict (id) do nothing;

alter table public.app_rules enable row level security;
drop policy if exists app_rules_read on public.app_rules;
create policy app_rules_read on public.app_rules for select to authenticated using (true);
drop policy if exists app_rules_edit on public.app_rules;
create policy app_rules_edit on public.app_rules for update to authenticated
  using ((select public.has_permission('system_admin', 'edit')))
  with check ((select public.has_permission('system_admin', 'edit')));

create or replace function public.knit_max_gain_pct()
returns numeric
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce((select max_fabric_gain_pct from public.app_rules where id), 3::numeric);
$$;
revoke all on function public.knit_max_gain_pct() from public, anon;
grant execute on function public.knit_max_gain_pct() to authenticated;

CREATE OR REPLACE FUNCTION public.knitting_receipt_post(p_order_id uuid, p_header jsonb, p_fabrics jsonb, p_returns jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o record;
  f jsonb;
  y record;
  c record;
  kf record;
  ky record;
  v_proc uuid;
  v_rcpt uuid;
  v_code text;
  v_date date := coalesce(nullif(p_header->>'receipt_date', '')::date, current_date);
  v_re uuid;
  v_iwo uuid;
  v_net numeric;
  v_need numeric;
  v_store uuid;
  v_bin uuid;
  v_lot text;
  v_bill numeric := 0;
  v_pay uuid;
  v_n integer := 0;
  v_kg numeric;
  v_kind text;
  v_gain numeric := public.knit_max_gain_pct();
  v_had numeric;
  v_cap numeric;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to receive knitted fabric' using errcode = '42501';
  end if;
  select * into o from public.process_orders where id = p_order_id for update;
  if not found or o.process_type <> 'knitting' then
    raise exception 'Knitting order not found' using errcode = 'P0002';
  end if;
  if not public.is_current_location(o.location_id) then
    raise exception 'A knitting order is received in the unit that raised it — switch unit in the top bar' using errcode = '42501';
  end if;
  if o.status not in ('in_process', 'partially_received') then
    raise exception 'Knitting order % is %: fabric is received once yarn has gone out', coalesce(o.code, ''), o.status using errcode = 'P0001';
  end if;
  if o.close_pending then
    raise exception 'Knitting order % is waiting for the MD to approve its close — nothing more can be received', coalesce(o.code, '') using errcode = 'P0001';
  end if;
  if jsonb_array_length(coalesce(p_fabrics, '[]'::jsonb)) = 0 and jsonb_array_length(coalesce(p_returns, '[]'::jsonb)) = 0 then
    raise exception 'Enter the fabric received, or the yarn returned' using errcode = 'P0001';
  end if;
  -- 0831 (client 2026-11-11): a Fabric Receipt and a Yarn Return are separate documents.
  if jsonb_array_length(coalesce(p_fabrics, '[]'::jsonb)) > 0 and jsonb_array_length(coalesce(p_returns, '[]'::jsonb)) > 0 then
    raise exception 'A fabric receipt and a yarn return are posted separately — post the fabric first, then the return' using errcode = 'P0001';
  end if;
  v_kind := case when jsonb_array_length(coalesce(p_fabrics, '[]'::jsonb)) > 0 then 'fabric' else 'yarn_return' end;
  -- 0837: the knitter's own DC is the paper the fabric came on — both halves are asked for.
  if v_kind = 'fabric' and (nullif(btrim(coalesce(p_header->>'vendor_dc_no', '')), '') is null
                           or nullif(p_header->>'vendor_dc_date', '') is null) then
    raise exception 'Enter the Knitter DC No and Knitter DC Date the fabric came with' using errcode = 'P0001';
  end if;
  select id into v_proc from public.stores
   where location_id = o.location_id and store_type = 'processing' and is_active order by code limit 1;
  if v_proc is null then
    raise exception 'This unit has no Processing store' using errcode = 'P0001';
  end if;
  select x.garment_order_id, x.iwo_id into v_re, v_iwo from public.stock_owner_for('process_order', o.id, null) x;

  insert into public.knitting_receipts (kind, process_order_id, location_id, receipt_date, vendor_dc_no, vendor_dc_date, vehicle_no, notes, transporter)
  values (v_kind, o.id, o.location_id, v_date, nullif(upper(btrim(coalesce(p_header->>'vendor_dc_no', ''))), ''),
          nullif(p_header->>'vendor_dc_date', '')::date, nullif(upper(btrim(coalesce(p_header->>'vehicle_no', ''))), ''),
          nullif(upper(btrim(coalesce(p_header->>'notes', ''))), ''),
          nullif(upper(btrim(coalesce(p_header->>'transporter', ''))), ''))
  returning id, code into v_rcpt, v_code;

  for f in select * from jsonb_array_elements(coalesce(p_fabrics, '[]'::jsonb)) loop
    v_net := nullif(f->>'net_kg', '')::numeric;
    if v_net is null or v_net <= 0 then
      continue;
    end if;
    select pf.*, i.name as fabric_name into kf
      from public.process_order_knit_fabrics pf join public.items i on i.id = pf.fabric_item_id
     where pf.id = nullif(f->>'knit_fabric_id', '')::uuid and pf.process_order_id = o.id;
    if kf.id is null then
      raise exception 'A fabric line is not on this knitting order' using errcode = 'P0001';
    end if;
    -- 0881: at most the programme + the allowed gain %, over every receipt of this line.
    select coalesce(sum(rf.net_kg), 0) into v_had from public.knitting_receipt_fabrics rf where rf.knit_fabric_id = kf.id;
    v_cap := round(coalesce(kf.programmed_kg, 0) * (1 + v_gain / 100), 3);
    if v_had + v_net > v_cap + 0.0005 then
      raise exception '%: % kg would be received against % kg programmed — at most % kg (% %% gain allowed). Check the weight.',
        kf.fabric_name || coalesce(' Fin ' || kf.finished_dia, ''), round(v_had + v_net, 3), round(kf.programmed_kg, 3), v_cap, v_gain
        using errcode = 'P0001';
    end if;
    select x.garment_order_id, x.iwo_id into v_re, v_iwo from public.knit_fabric_owner(kf.id) x;
    v_store := nullif(f->>'store_id', '')::uuid;
    if v_store is null or not exists (select 1 from public.stores s where s.id = v_store and s.location_id = o.location_id
                                       and s.store_type not in ('transit', 'processing')) then
      raise exception '%: pick a store of this unit to receive into', kf.fabric_name using errcode = 'P0001';
    end if;
    v_bin := nullif(f->>'bin_id', '')::uuid;
    if v_bin is not null and not exists (select 1 from public.bins b where b.id = v_bin and (b.store_id is null or b.store_id = v_store)) then
      raise exception '%: that bin is not in the chosen store', kf.fabric_name using errcode = 'P0001';
    end if;
    v_lot := coalesce(nullif(upper(btrim(coalesce(f->>'lot_no', ''))), ''), v_code);
    v_n := v_n + 1;

    insert into public.knitting_receipt_fabrics
      (receipt_id, knit_fabric_id, fabric_item_id, rolls, net_kg, gross_kg, received_dia, store_id, bin_id, lot_no, sort_order)
    values (v_rcpt, kf.id, kf.fabric_item_id, nullif(f->>'rolls', '')::integer, v_net, nullif(f->>'gross_kg', '')::numeric,
            nullif(upper(btrim(coalesce(f->>'received_dia', ''))), ''), v_store, v_bin, v_lot, v_n);

    insert into public.stock_ledger
      (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id,
       note, lot_no, garment_order_id, iwo_id)
    values (v_store, v_bin, kf.fabric_item_id, 'receipt', v_net, v_date, o.location_id, 'knitting_receipt', v_rcpt,
            'Knitted fabric from ' || coalesce(o.code, ''), v_lot, v_re, v_iwo);
    v_bill := v_bill + v_net * coalesce(kf.rate_per_kg, 0);

    for ky in select py.*, i.name as yarn_name from public.process_order_knit_yarns py join public.items i on i.id = py.yarn_item_id
               where py.knit_fabric_id = kf.id order by py.sno loop
      -- 0857: the knitter's own yarn was never ours to draw.
      continue when ky.by_vendor;
      v_need := round(v_net * ky.blend_pct / 100, 3);
      continue when v_need <= 0;
      for c in select * from public.knitting_take_from_dc(ky.process_order_line_id, v_need, ky.yarn_name || ' for ' || kf.fabric_name) loop
        insert into public.stock_ledger
          (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id,
           note, lot_no, garment_order_id, iwo_id)
        values (v_proc, null, ky.yarn_item_id, 'issue', c.qty, v_date, o.location_id, 'knitting_receipt', v_rcpt,
                'Knitted into ' || kf.fabric_name || ' on ' || coalesce(o.code, ''), c.lot_no, v_re, v_iwo);
        insert into public.knitting_receipt_yarns (receipt_id, process_order_id, knit_yarn_id, yarn_item_id, dc_line_id, kind, qty_kg, lot_no)
        values (v_rcpt, o.id, ky.id, ky.yarn_item_id, c.dc_line_id, 'used', c.qty, c.lot_no);
      end loop;
    end loop;
  end loop;

  for f in select * from jsonb_array_elements(coalesce(p_returns, '[]'::jsonb)) loop
    v_kg := nullif(f->>'kg', '')::numeric;
    continue when v_kg is null or v_kg <= 0;
    select py.*, i.name as yarn_name into ky
      from public.process_order_knit_yarns py
      join public.process_order_knit_fabrics pf on pf.id = py.knit_fabric_id
      join public.items i on i.id = py.yarn_item_id
     where py.id = nullif(f->>'knit_yarn_id', '')::uuid and pf.process_order_id = o.id;
    if ky.id is null then
      raise exception 'A returned yarn is not on this knitting order' using errcode = 'P0001';
    end if;
    select x.garment_order_id, x.iwo_id into v_re, v_iwo from public.knit_fabric_owner(ky.knit_fabric_id) x;
    v_store := nullif(f->>'store_id', '')::uuid;
    if v_store is null or not exists (select 1 from public.stores s where s.id = v_store and s.location_id = o.location_id
                                       and s.store_type not in ('transit', 'processing')) then
      raise exception '%: pick the store the returned yarn goes back to', ky.yarn_name using errcode = 'P0001';
    end if;
    v_bin := nullif(f->>'bin_id', '')::uuid;
    v_n := v_n + 1;
    for c in select * from public.knitting_take_from_dc(ky.process_order_line_id, v_kg, ky.yarn_name || ' returned') loop
      insert into public.stock_ledger
        (store_id, bin_id, item_id, movement_type, quantity, counterparty_store_id, txn_date, location_id,
         reference_type, reference_id, note, lot_no, garment_order_id, iwo_id)
      values
        (v_proc, null, ky.yarn_item_id, 'transfer_out', c.qty, v_store, v_date, o.location_id, 'knitting_receipt', v_rcpt,
         'Yarn returned by the knitter on ' || coalesce(o.code, ''), c.lot_no, v_re, v_iwo),
        (v_store, v_bin, ky.yarn_item_id, 'transfer_in', c.qty, v_proc, v_date, o.location_id, 'knitting_receipt', v_rcpt,
         'Yarn returned by the knitter on ' || coalesce(o.code, ''), c.lot_no, v_re, v_iwo);
      insert into public.knitting_receipt_yarns
        (receipt_id, process_order_id, knit_yarn_id, yarn_item_id, dc_line_id, kind, qty_kg, bags, lot_no, store_id, bin_id)
      values (v_rcpt, o.id, ky.id, ky.yarn_item_id, c.dc_line_id, 'returned', c.qty, nullif(f->>'bags', '')::integer, c.lot_no, v_store, v_bin);
    end loop;
  end loop;

  if v_n = 0 then
    raise exception 'Enter the fabric received, or the yarn returned' using errcode = 'P0001';
  end if;

  perform public.knitting_refresh_dc_status(o.id);
  update public.process_orders set status = 'partially_received' where id = o.id and status = 'in_process';

  if v_bill > 0 then
    insert into public.payables
      (master_vendor_id, process_order_id, bill_no, bill_date, currency_code, amount, tax_amount, total_amount,
       match_status, status, location_id, notes)
    values
      (o.vendor_id, o.id, nullif(upper(btrim(coalesce(p_header->>'vendor_dc_no', ''))), ''), v_date,
       coalesce(o.currency_code, 'INR'), round(v_bill, 2), round(v_bill * coalesce(o.gst_rate_pct, 0) / 100, 2),
       round(v_bill, 2) + round(v_bill * coalesce(o.gst_rate_pct, 0) / 100, 2), 'matched', 'draft', o.location_id,
       'Knitting ' || coalesce(o.code, '') || ' · receipt ' || coalesce(v_code, '') || ' · fabric kg × rate')
    returning id into v_pay;
    update public.knitting_receipts set payable_id = v_pay where id = v_rcpt;
  end if;

  return v_rcpt;
end;
$function$;
