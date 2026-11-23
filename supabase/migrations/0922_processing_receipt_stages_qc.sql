-- 0922 · PROCESSING GRN — STAGE WEIGHTS, QC STATUS, BIN SPLIT, AND THE LINKED ROUTE
--        (doc/process/processing-multi-stage-plan.md D2 · D3 · D4, user 2026-11-20).
--
-- The processing GRN is process_receipt_post (0787) writing dc_receipts + dc_receipt_lines. It is SHARED
-- with the general Job Work receipt (Stores ▸ Process DC), so everything added here is OPTIONAL per line:
-- a payload with none of the new keys behaves exactly as before.
--
-- STAGE WEIGHTS (D2). A Multiple Process DC (process_orders.chain_type = 'multiple') is one DC and one GRN
--   but N steps at the same vendor. Each receipt line now records, per step: Vendor Received and Vendor
--   Delivered (dc_receipt_line_stages). Loss is COMPUTED (received − delivered), never stored. The RPC
--   REFUSES a chain line whose stages are missing, not one per chain step in sno order 1..n, whose step-1
--   received ≠ the line's used kg, whose step k+1 received ≠ step k delivered, or whose LAST delivered ≠
--   the kg received into stock. A step over its chain step's loss_pct is not refused — it is written onto
--   the processor's draft bill as excess loss, as the line-level check (0787) already does.
--
-- QC (D4) — exactly 0882's rule for knitting, on dc_receipt_lines:
--   qc_status passed | pending | failed (default passed), qc_action rejection | replacement (iff failed),
--   qc_reason (iff failed), qc_decided_at / _by.
--   PASSED  = today: input used leaves the Processing store, output into the store / bin(s), used × rate
--             on the processor's draft bill.
--   PENDING = the input IS used (the fabric has left the processor — its balance at the processor must be
--             net of it), but NO output stock, NO bin, NO bill. processing_qc_decide() passes it (store and
--             bins picked THEN) or fails it.
--   FAILED  = no usable stock, no bill. The used kg goes back on the processor's balance (the DC reopens,
--             the input returns to the Processing store — the fabric is theirs to redo), the received kg
--             sits in the unit's Rejection store and goes on a draft vendor_returns DC — 'rejection' or
--             'replacement', one per GRN and kind. A debit note is raised only when the bill carrying that
--             kg is already past draft; a draft bill is reduced. A line may be FAILED at receipt.
--   A processing delivery cannot be CLOSED while a line is pending QC (processing_order_close).
--
-- BIN SPLIT. dc_receipt_line_bins(receipt_line_id, bin_id, rolls, net_kg); `bins` on a passed line must
--   sum to its received kg (3 dp), no bin twice, every bin in the chosen store. One stock row per bin,
--   same lot. No `bins` → the single bin_id, unchanged.
--
-- THE LOT IS STATED (not left to stamp_stock_lot). The receipt's stock rows now carry the DC LINE's own
--   lot; the trigger used to pick the first lot of the DC matching the item, which on a two-line DC of
--   one fabric could stamp line 2's fabric with line 1's lot. The route below is derived through the lot,
--   so the lot has to be right. A DC line with no lot still falls back to the trigger.
--
-- THE ROUTE (D3). processing_route_hops (view, security_invoker): per lot, every processing DC line that
--   sent it, in DC order — Dyeing at vendor A, then the GRN's lot sent on to Stenter at vendor B — with
--   sent, received (failed excluded) and loss. No new column: GRN 1's lot IS what DC 2 sends.
--
-- DELETE (processing_receipt_delete, 0873 strict LIFO) still reverses by the ledger — bins, the Rejection
--   store and the put-back net out per (store, bin, lot) — and now also removes the line's draft
--   vendor_return lines, an emptied draft DC, a draft debit note and a QC-time draft bill. It REFUSES when
--   a Rejection / Replacement DC already went out, or a debit note / bill is past draft. Stage and bin
--   rows cascade with the line. processing_fabric_return_post (0877) is untouched: it reads dc_line_items
--   only, and a failed line's put-back makes that kg returnable again — which is correct.
--
-- EMBEDS (AGENTS.md "A SECOND FK BREAKS EVERY EXISTING EMBED"). dc_receipt_lines.qc_decided_by,
--   .vendor_return_id, .qc_payable_id, vendor_returns.dc_receipt_id and vendor_return_lines.dc_receipt_line_id
--   are DELIBERATELY plain uuids: an FK from dc_receipt_lines to profiles would make it a junction between
--   dc_receipts and profiles (dc_receipts.created_by), and vendor_returns → dc_receipts would do the same
--   for stores / profiles. Written only by the SECURITY DEFINER functions here; cleared by the delete.
--   dc_receipt_line_bins.bin_id DOES reference bins (as 0882's knitting_receipt_fabric_bins does): no code
--   embeds bins from dc_receipt_lines today (checked 2026-11-20) — name the FK (`bins!bin_id`) if one ever does.
--
-- Every function re-created here was started from its LIVE body (pg_get_functiondef, 2026-11-20):
--   process_receipt_post, processing_receipt_delete, processing_order_close.

-- ── columns ──────────────────────────────────────────────────────────────────────────────────────
alter table public.dc_receipt_lines
  add column if not exists qc_status text not null default 'passed',
  add column if not exists qc_action text,
  add column if not exists qc_reason text,
  add column if not exists qc_decided_at timestamptz,
  add column if not exists qc_decided_by uuid,       -- no FK: see EMBEDS
  add column if not exists vendor_return_id uuid,    -- no FK: see EMBEDS
  add column if not exists qc_payable_id uuid;       -- no FK: the draft bill a QC pass raised when the receipt's own had moved on
alter table public.dc_receipt_lines drop constraint if exists dc_receipt_lines_qc_status_check;
alter table public.dc_receipt_lines add constraint dc_receipt_lines_qc_status_check
  check (qc_status in ('passed', 'pending', 'failed'));
alter table public.dc_receipt_lines drop constraint if exists dc_receipt_lines_qc_action_check;
alter table public.dc_receipt_lines add constraint dc_receipt_lines_qc_action_check
  check ((qc_status = 'failed') = (qc_action is not null) and (qc_action is null or qc_action in ('rejection', 'replacement')));
alter table public.dc_receipt_lines drop constraint if exists dc_receipt_lines_qc_reason_check;
alter table public.dc_receipt_lines add constraint dc_receipt_lines_qc_reason_check
  check (qc_status <> 'failed' or nullif(btrim(coalesce(qc_reason, '')), '') is not null);
alter table public.dc_receipt_lines drop constraint if exists dc_receipt_lines_store_when_passed;
alter table public.dc_receipt_lines add constraint dc_receipt_lines_store_when_passed
  check (qc_status <> 'passed' or received_qty <= 0 or store_id is not null);
create index if not exists dc_receipt_lines_pending_idx on public.dc_receipt_lines (receipt_id) where qc_status = 'pending';
create index if not exists dc_receipt_lines_dc_line_idx on public.dc_receipt_lines (dc_line_id);

alter table public.vendor_returns add column if not exists dc_receipt_id uuid;              -- no FK: see EMBEDS
create index if not exists vendor_returns_dc_receipt_idx on public.vendor_returns (dc_receipt_id) where dc_receipt_id is not null;
alter table public.vendor_return_lines add column if not exists dc_receipt_line_id uuid;    -- no FK: see EMBEDS

-- ── stage weights ────────────────────────────────────────────────────────────────────────────────
create table if not exists public.dc_receipt_line_stages (
  id uuid primary key default gen_random_uuid(),
  receipt_line_id uuid not null references public.dc_receipt_lines(id) on delete cascade,
  sno integer not null check (sno >= 1),
  process_id uuid not null references public.processes(id),
  received_kg numeric(14, 3) not null check (received_kg >= 0),
  delivered_kg numeric(14, 3) not null check (delivered_kg >= 0),
  created_at timestamptz not null default now(),
  unique (receipt_line_id, sno)
);
create index if not exists dc_receipt_line_stages_process_idx on public.dc_receipt_line_stages (process_id);

-- ── bin split ────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.dc_receipt_line_bins (
  id uuid primary key default gen_random_uuid(),
  receipt_line_id uuid not null references public.dc_receipt_lines(id) on delete cascade,
  bin_id uuid not null references public.bins(id),
  rolls integer check (rolls is null or rolls >= 0),
  net_kg numeric not null check (net_kg > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (receipt_line_id, bin_id)
);
create index if not exists dc_receipt_line_bins_bin_idx on public.dc_receipt_line_bins (bin_id);

-- The parent (dc_receipt_lines) has a SELECT policy only — every write goes through the SECURITY DEFINER
-- functions below. Same here, with the parent's own predicate through the receipt.
-- location-scope: follows dc_receipts.location_id through its parent line.
alter table public.dc_receipt_line_stages enable row level security;
drop policy if exists dc_receipt_line_stages_read on public.dc_receipt_line_stages;
create policy dc_receipt_line_stages_read on public.dc_receipt_line_stages for select to authenticated
  using (((select public.has_permission('stores', 'view')) or (select public.has_permission('materials_purchase', 'view')))
         and exists (select 1 from public.dc_receipt_lines l join public.dc_receipts r on r.id = l.receipt_id
                      where l.id = dc_receipt_line_stages.receipt_line_id
                        and coalesce(r.location_id = (select public.current_location()), false)));
alter table public.dc_receipt_line_bins enable row level security;
drop policy if exists dc_receipt_line_bins_read on public.dc_receipt_line_bins;
create policy dc_receipt_line_bins_read on public.dc_receipt_line_bins for select to authenticated
  using (((select public.has_permission('stores', 'view')) or (select public.has_permission('materials_purchase', 'view')))
         and exists (select 1 from public.dc_receipt_lines l join public.dc_receipts r on r.id = l.receipt_id
                      where l.id = dc_receipt_line_bins.receipt_line_id
                        and coalesce(r.location_id = (select public.current_location()), false)));

-- ── helper: a line's output into stock (one bin, or a split) ─────────────────────────────────────
create or replace function public.processing_receipt_stock_in(p_line uuid, p_store uuid, p_bin uuid, p_bins jsonb, p_date date, p_note text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  l  record;
  k  record;
  dl record;
  v_name text;
  v_lot text;
  v_bins jsonb := coalesce(p_bins, '[]'::jsonb);
  v_sum numeric := 0;
  e  jsonb;
  b  record;
  v_n integer := 0;
begin
  select * into l from public.dc_receipt_lines where id = p_line;
  select * into k from public.dc_receipts where id = l.receipt_id;
  select * into dl from public.dc_line_items where id = l.dc_line_id;
  v_name := coalesce(dl.description, 'A line');
  v_lot := nullif(upper(btrim(coalesce(dl.lot_no, ''))), '');
  if coalesce(l.received_qty, 0) <= 0 then
    return;
  end if;
  if p_store is null or not exists (select 1 from public.stores s where s.id = p_store and s.location_id = k.location_id
                                     and s.store_type not in ('transit', 'processing', 'rejection')) then
    raise exception '%: pick a store of this unit to receive into', v_name using errcode = 'P0001';
  end if;
  if jsonb_typeof(v_bins) <> 'array' then
    raise exception '%: the bin split is not a list', v_name using errcode = 'P0001';
  end if;
  delete from public.dc_receipt_line_bins where receipt_line_id = l.id;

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
      if exists (select 1 from public.dc_receipt_line_bins where receipt_line_id = l.id and bin_id = (e->>'bin_id')::uuid) then
        raise exception '%: the same bin is in the split twice — put its kg on one row', v_name using errcode = 'P0001';
      end if;
      insert into public.dc_receipt_line_bins (receipt_line_id, bin_id, rolls, net_kg, sort_order)
      values (l.id, (e->>'bin_id')::uuid, nullif(e->>'rolls', '')::integer, round((e->>'net_kg')::numeric, 3), v_n);
      v_n := v_n + 1;
      v_sum := v_sum + round((e->>'net_kg')::numeric, 3);
    end loop;
    if round(v_sum, 3) <> round(l.received_qty, 3) then
      raise exception '%: the bins hold % kg but the line received is % kg — the split must add up to the line',
        v_name, round(v_sum, 3), round(l.received_qty, 3) using errcode = 'P0001';
    end if;
    for b in select bin_id, net_kg from public.dc_receipt_line_bins where receipt_line_id = l.id order by sort_order loop
      insert into public.stock_ledger
        (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id, note,
         lot_no, finishing_dia, knitting_dia)
      values (p_store, b.bin_id, l.output_item_id, 'receipt', b.net_kg, p_date, k.location_id, 'dc_receipt', k.id, p_note,
              v_lot, dl.finishing_dia, dl.knitting_dia);
    end loop;
    update public.dc_receipt_lines set store_id = p_store, bin_id = null where id = l.id;
  else
    if p_bin is not null and not exists (select 1 from public.bins x where x.id = p_bin and (x.store_id is null or x.store_id = p_store)) then
      raise exception '%: that bin is not in the chosen store', v_name using errcode = 'P0001';
    end if;
    insert into public.stock_ledger
      (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id, note,
       lot_no, finishing_dia, knitting_dia)
    values (p_store, p_bin, l.output_item_id, 'receipt', l.received_qty, p_date, k.location_id, 'dc_receipt', k.id, p_note,
            v_lot, dl.finishing_dia, dl.knitting_dia);
    update public.dc_receipt_lines set store_id = p_store, bin_id = p_bin where id = l.id;
  end if;
end;
$$;
revoke all on function public.processing_receipt_stock_in(uuid, uuid, uuid, jsonb, date, text) from public, anon, authenticated;

-- ── helper: a failed line's used kg goes back on the processor's balance ─────────────────────────
create or replace function public.processing_qc_put_back(p_line uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  l  record;
  k  record;
  dl record;
  v_proc uuid;
begin
  select * into l from public.dc_receipt_lines where id = p_line;
  select * into k from public.dc_receipts where id = l.receipt_id;
  select * into dl from public.dc_line_items where id = l.dc_line_id for update;
  select id into v_proc from public.stores
   where location_id = k.location_id and store_type = 'processing' and is_active order by code limit 1;

  if coalesce(l.input_used_qty, 0) > 0 then
    insert into public.stock_ledger
      (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id, note,
       lot_no, finishing_dia, knitting_dia)
    values (v_proc, null, coalesce(l.input_item_id, dl.item_id), 'adjust_in', l.input_used_qty, current_date, k.location_id,
            'dc_receipt', k.id, 'QC failed on ' || coalesce(k.code, '') || ' — fabric back with the processor',
            nullif(upper(btrim(coalesce(dl.lot_no, ''))), ''), dl.finishing_dia, dl.knitting_dia);
    update public.dc_line_items set returned_qty = greatest(coalesce(returned_qty, 0) - l.input_used_qty, 0) where id = dl.id;
  end if;
  if l.process_order_line_id is not null then
    update public.process_order_lines set received_qty = greatest(coalesce(received_qty, 0) - l.received_qty, 0)
     where id = l.process_order_line_id;
  end if;

  update public.delivery_challans dc
     set status = case
           when not exists (select 1 from public.dc_line_items x where x.delivery_challan_id = dc.id
                             and coalesce(x.returned_qty, 0) + coalesce(x.shortage_qty, 0) > 0.0005) then 'issued'
           when not exists (select 1 from public.dc_line_items x where x.delivery_challan_id = dc.id
                             and coalesce(x.returned_qty, 0) + coalesce(x.shortage_qty, 0) < x.sent_qty - 0.0005) then 'closed'
           else 'partially_returned' end
   where dc.id = dl.delivery_challan_id and dc.status in ('issued', 'partially_returned', 'closed');
  update public.process_orders set status = 'partially_received'
   where id = k.process_order_id and status = 'received';
end;
$$;
revoke all on function public.processing_qc_put_back(uuid) from public, anon, authenticated;

-- ── helper: failed output → Rejection store + a draft Rejection / Replacement DC ─────────────────
create or replace function public.processing_qc_send_back(p_line uuid, p_action text, p_reason text)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  l  record;
  k  record;
  o  record;
  dl record;
  v_rej uuid;
  v_unit text;
  v_vr uuid;
  v_sort integer;
  v_kind text := case when p_action = 'rejection' then 'rejection' else 'replacement' end;
begin
  select * into l from public.dc_receipt_lines where id = p_line;
  if coalesce(l.received_qty, 0) <= 0 then
    return null;   -- nothing came back to send back
  end if;
  select * into k from public.dc_receipts where id = l.receipt_id;
  select * into o from public.process_orders where id = k.process_order_id;
  select * into dl from public.dc_line_items where id = l.dc_line_id;
  select coalesce(name, code) into v_unit from public.locations where id = k.location_id;
  select id into v_rej from public.stores
   where location_id = k.location_id and store_type = 'rejection' and is_active order by code limit 1;
  if v_rej is null then
    raise exception '% has no Rejection store — set one up under Stores before failing fabric', coalesce(v_unit, 'This unit')
      using errcode = 'P0001';
  end if;

  insert into public.stock_ledger
    (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id, note,
     lot_no, finishing_dia, knitting_dia)
  values (v_rej, null, l.output_item_id, 'receipt', l.received_qty, current_date, k.location_id, 'dc_receipt', k.id,
          'Processed fabric failed QC — ' || coalesce(k.code, '') || ' (' || v_kind || ')',
          nullif(upper(btrim(coalesce(dl.lot_no, ''))), ''), dl.finishing_dia, dl.knitting_dia);

  -- One draft DC per processing GRN and kind, as grn_qc_decide / knitting_qc_send_back keep one per GRN.
  select id into v_vr from public.vendor_returns
   where status = 'draft' and dc_kind = v_kind and store_id = v_rej and dc_receipt_id = k.id
   order by created_at limit 1;
  if v_vr is null then
    insert into public.vendor_returns (store_id, master_vendor_id, dc_receipt_id, reason, return_date, status, notes, dc_kind)
    values (v_rej, o.vendor_id, k.id,
            case when v_kind = 'rejection' then 'Rejected at QC — Processing GRN ' else 'For replacement (QC) — Processing GRN ' end
              || coalesce(k.code, ''),
            current_date, 'draft',
            'Processing delivery ' || coalesce(o.code, '') || case when v_kind = 'replacement' then ' — the processor is to redo it and send it again' else '' end,
            v_kind)
    returning id into v_vr;
  end if;
  select coalesce(max(sort_order), 0) + 1 into v_sort from public.vendor_return_lines where vendor_return_id = v_vr;
  insert into public.vendor_return_lines
    (vendor_return_id, item_id, return_qty, replacement_qty, sort_order, rejection_action, dc_receipt_line_id)
  values (v_vr, l.output_item_id, l.received_qty, 0, v_sort, case when v_kind = 'rejection' then 'return' else 'replace' end, l.id);
  update public.dc_receipt_lines set vendor_return_id = v_vr where id = l.id;
  return v_vr;
end;
$$;
revoke all on function public.processing_qc_send_back(uuid, text, text) from public, anon, authenticated;

-- ── process_receipt_post — live body + stages + QC + bin split + stated lot ─────────────────────
CREATE OR REPLACE FUNCTION public.process_receipt_post(p_dc_id uuid, p_lines jsonb, p_header jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  d record;
  o record;
  l record;
  ol record;
  j jsonb;
  st record;
  e jsonb;
  v_proc uuid;
  v_receipt uuid;
  v_line uuid;
  v_left numeric;
  v_recv numeric;
  v_used numeric;
  v_loss numeric;
  v_pct numeric;
  v_excess numeric;
  v_out uuid;
  v_store uuid;
  v_bin uuid;
  v_bill numeric := 0;
  v_excess_note text;
  v_n integer := 0;
  v_pay uuid;
  v_date date := coalesce(nullif(p_header->>'receipt_date', '')::date, current_date);
  -- 0922
  v_qc text;
  v_action text;
  v_reason text;
  v_lot text;
  v_name text;
  v_steps integer;
  v_prev numeric;
  v_sr numeric;
  v_sd numeric;
  v_spct numeric;
begin
  select * into d from public.delivery_challans where id = p_dc_id for update;
  if not found or d.dc_kind <> 'process' then
    raise exception 'Process DC not found' using errcode = 'P0002';
  end if;
  if not (public.has_permission('stores', 'edit') or public.has_permission('materials_purchase', 'edit')) then
    raise exception 'You do not have permission to receive job work' using errcode = '42501';
  end if;
  if not public.is_current_location(d.location_id) then
    raise exception 'Job work comes back to the unit that sent it — switch unit in the top bar' using errcode = '42501';
  end if;
  if d.status not in ('issued', 'partially_returned') then
    raise exception 'This DC is not out at a processor' using errcode = 'P0001';
  end if;
  if d.process_order_id is null then
    raise exception 'This DC has no Process Order — receive it on Purchase ▸ Delivery Challans' using errcode = 'P0001';
  end if;
  select * into o from public.process_orders where id = d.process_order_id for update;

  select id into v_proc from public.stores
   where location_id = d.location_id and store_type = 'processing' and is_active order by code limit 1;
  if v_proc is null then
    raise exception 'This unit has no Processing store' using errcode = 'P0001';
  end if;

  -- 0922: a chain delivery's steps (none for a single process or a general Job Work order).
  select count(*) into v_steps from public.process_order_chain_steps
   where process_order_id = o.id and o.chain_type = 'multiple';

  insert into public.dc_receipts (delivery_challan_id, process_order_id, location_id, receipt_date, vendor_dc_no, notes)
  values (p_dc_id, o.id, d.location_id, v_date, nullif(btrim(coalesce(p_header->>'vendor_dc_no', '')), ''),
          nullif(btrim(coalesce(p_header->>'notes', '')), ''))
  returning id into v_receipt;

  for l in select * from public.dc_line_items where delivery_challan_id = p_dc_id order by sort_order loop
    j := null;
    select e2.value into j from jsonb_array_elements(p_lines) e2 where e2.value->>'dc_line_id' = l.id::text limit 1;
    continue when j is null;
    v_left := coalesce(l.sent_qty, 0) - coalesce(l.returned_qty, 0);
    continue when v_left <= 0;
    v_name := coalesce(l.description, 'A line');
    v_recv := coalesce(nullif(j->>'received_qty', '')::numeric, 0);
    v_used := case when coalesce((j->>'close_balance')::boolean, false) then v_left
                   else coalesce(nullif(j->>'input_used_qty', '')::numeric, 0) end;
    continue when v_recv <= 0 and v_used <= 0;
    if v_used <= 0 then
      raise exception '%: say how much of what was sent this used', v_name using errcode = 'P0001';
    end if;
    if v_used > v_left + 0.0005 then
      raise exception '%: only % is still at the processor', v_name, v_left using errcode = 'P0001';
    end if;
    if v_recv < 0 then
      raise exception '%: received cannot be negative', v_name using errcode = 'P0001';
    end if;

    -- 0922: QC status of the line.
    v_qc := lower(coalesce(nullif(btrim(coalesce(j->>'qc_status', '')), ''), 'passed'));
    if v_qc not in ('passed', 'pending', 'failed') then
      raise exception '%: QC status is Passed, Pending or Failed', v_name using errcode = 'P0001';
    end if;
    v_action := lower(nullif(btrim(coalesce(j->>'qc_action', '')), ''));
    v_reason := nullif(upper(btrim(coalesce(j->>'qc_reason', ''))), '');
    if v_qc = 'failed' then
      if v_action is null or v_action not in ('rejection', 'replacement') then
        raise exception '%: failed fabric goes back for Rejection or Replacement — pick one', v_name using errcode = 'P0001';
      end if;
      if v_reason is null then
        raise exception '%: say why the fabric failed QC', v_name using errcode = 'P0001';
      end if;
    end if;

    select * into ol from public.process_order_lines where id = l.process_order_line_id;
    v_out := coalesce(nullif(j->>'output_item_id', '')::uuid, ol.output_item_id, l.item_id);
    v_store := nullif(j->>'store_id', '')::uuid;
    v_bin := nullif(j->>'bin_id', '')::uuid;
    v_lot := nullif(upper(btrim(coalesce(l.lot_no, ''))), '');
    if v_qc = 'passed' and v_recv > 0 and (v_store is null or not exists (
      select 1 from public.stores s where s.id = v_store and s.location_id = d.location_id and s.store_type not in ('transit', 'processing'))) then
      raise exception '%: pick a store of this unit to receive into', v_name using errcode = 'P0001';
    end if;
    if v_qc <> 'passed' and v_store is not null and not exists (
      select 1 from public.stores s where s.id = v_store and s.location_id = d.location_id
         and s.store_type not in ('transit', 'processing', 'rejection')) then
      v_store := null;   -- a pending line only remembers a store it could later go into
    end if;

    -- 0922: stage weights — required on every line of a chain DC, one per step, in order. The one
    -- exception: a line that brings nothing back (a Close of the balance, received 0) may send no stages —
    -- there is no step-by-step story to tell, only a written-off balance.
    if v_steps > 0 and v_recv <= 0 and coalesce(jsonb_array_length(case when jsonb_typeof(j->'stages') = 'array' then j->'stages' end), 0) = 0 then
      null;
    elsif v_steps > 0 then
      if jsonb_typeof(j->'stages') is distinct from 'array' or jsonb_array_length(j->'stages') <> v_steps then
        raise exception '%: enter Vendor Received and Vendor Delivered for each of the % steps', v_name, v_steps using errcode = 'P0001';
      end if;
      v_prev := v_used;
      for st in
        select cs.sno, cs.process_id, cs.loss_pct, p.name as process_name, x.value as stage, x.ord
          from public.process_order_chain_steps cs
          join public.processes p on p.id = cs.process_id
          left join lateral (select e3.value, e3.ord from jsonb_array_elements(j->'stages') with ordinality e3(value, ord)
                              where (e3.value->>'sno')::integer = cs.sno limit 1) x on true
         where cs.process_order_id = o.id
         order by cs.sno
      loop
        if st.stage is null then
          raise exception '%: step % (%) has no weights', v_name, st.sno, st.process_name using errcode = 'P0001';
        end if;
        if st.ord <> st.sno then
          raise exception '%: the steps are out of order — step % must come % in the list', v_name, st.sno, st.sno using errcode = 'P0001';
        end if;
        v_sr := round(coalesce(nullif(st.stage->>'received_kg', '')::numeric, 0), 3);
        v_sd := round(coalesce(nullif(st.stage->>'delivered_kg', '')::numeric, 0), 3);
        if v_sr < 0 or v_sd < 0 then
          raise exception '%: step % weights cannot be negative', v_name, st.sno using errcode = 'P0001';
        end if;
        if abs(v_sr - round(v_prev, 3)) > 0.0005 then
          if st.sno = 1 then
            raise exception '%: step 1 (%) received % kg must be the % kg used', v_name, st.process_name, v_sr, round(v_used, 3)
              using errcode = 'P0001';
          else
            raise exception '%: step % (%) received % kg must be step %''s delivered % kg', v_name, st.sno, st.process_name,
              v_sr, st.sno - 1, round(v_prev, 3) using errcode = 'P0001';
          end if;
        end if;
        v_spct := case when v_sr > 0 then round((v_sr - v_sd) / v_sr * 100, 2) end;
        if v_spct is not null and v_spct > coalesce(st.loss_pct, 0) + 0.005 and coalesce(st.loss_pct, 0) > 0 then
          v_excess_note := concat_ws('; ', v_excess_note,
            v_name || ' step ' || st.sno || ' ' || st.process_name || ': loss ' || v_spct || '% vs allowed ' || st.loss_pct || '%');
        end if;
        v_prev := v_sd;
      end loop;
      if abs(round(v_prev, 3) - round(v_recv, 3)) > 0.0005 then
        raise exception '%: the last step delivered % kg but % kg is received — they must be the same', v_name, round(v_prev, 3), round(v_recv, 3)
          using errcode = 'P0001';
      end if;
    end if;

    v_loss := v_used - v_recv;
    v_pct := case when v_used > 0 then round(v_loss / v_used * 100, 2) end;
    v_excess := case when o.allowed_loss_pct is null then 0
                     else greatest(round(v_loss - v_used * o.allowed_loss_pct / 100, 3), 0) end;

    -- The input used leaves the Processing store whatever QC decides (the fabric has left the processor);
    -- a later FAIL puts it back (processing_qc_put_back).
    insert into public.stock_ledger
      (store_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id, note,
       lot_no, finishing_dia, knitting_dia)  -- 0890: the DC line's dia (NULL = the trigger resolves it)
    values
      (v_proc, l.item_id, 'issue', v_used, v_date, d.location_id, 'dc_receipt', v_receipt,
       'Used in ' || coalesce(o.process_type, 'processing') || ' on ' || coalesce(d.code, '')
         || case when v_loss > 0 then ' (loss ' || v_loss || ')' else '' end,
       v_lot, l.finishing_dia, l.knitting_dia);

    insert into public.dc_receipt_lines
      (receipt_id, dc_line_id, process_order_line_id, input_item_id, output_item_id, received_qty, input_used_qty,
       loss_qty, loss_pct, allowed_loss_pct, excess_loss_qty, close_balance, store_id, bin_id, lot_no, sort_order, qc_status)
    values
      (v_receipt, l.id, l.process_order_line_id, l.item_id, v_out, v_recv, v_used,
       v_loss, v_pct, o.allowed_loss_pct, v_excess, coalesce((j->>'close_balance')::boolean, false), v_store,
       case when v_qc = 'passed' then v_bin end,
       nullif(upper(btrim(coalesce(j->>'lot_no', ''))), ''), v_n,
       case when v_qc = 'passed' then 'passed' else 'pending' end)
    returning id into v_line;

    if v_steps > 0 and jsonb_typeof(j->'stages') = 'array' then
      insert into public.dc_receipt_line_stages (receipt_line_id, sno, process_id, received_kg, delivered_kg)
      select v_line, cs.sno, cs.process_id,
             round(coalesce(nullif(x.value->>'received_kg', '')::numeric, 0), 3),
             round(coalesce(nullif(x.value->>'delivered_kg', '')::numeric, 0), 3)
        from public.process_order_chain_steps cs
        join lateral (select e4.value from jsonb_array_elements(j->'stages') e4 where (e4.value->>'sno')::integer = cs.sno limit 1) x on true
       where cs.process_order_id = o.id;
    end if;

    update public.dc_line_items set returned_qty = coalesce(returned_qty, 0) + v_used, returned_on = v_date where id = l.id;
    if l.process_order_line_id is not null then
      update public.process_order_lines set received_qty = coalesce(received_qty, 0) + v_recv where id = l.process_order_line_id;
    end if;

    if v_qc = 'passed' then
      perform public.processing_receipt_stock_in(v_line, v_store, v_bin, j->'bins', v_date,
        'Back from ' || coalesce(o.process_type, 'processing') || ' on ' || coalesce(d.code, ''));
      if l.process_order_line_id is not null then
        v_bill := v_bill + round(v_used * coalesce(ol.rate, 0), 2);
      end if;
    elsif v_qc = 'failed' then
      perform public.processing_qc_put_back(v_line);
      update public.dc_receipt_lines
         set qc_status = 'failed', qc_action = v_action, qc_reason = v_reason, qc_decided_at = now(), qc_decided_by = auth.uid()
       where id = v_line;
      perform public.processing_qc_send_back(v_line, v_action, v_reason);
    end if;

    if v_excess > 0 then
      v_excess_note := concat_ws('; ', v_excess_note,
        v_name || ': loss ' || v_pct || '% vs allowed ' || o.allowed_loss_pct || '% — excess ' || v_excess);
    end if;
    v_n := v_n + 1;
  end loop;

  if v_n = 0 then
    raise exception 'Enter what came back on at least one line' using errcode = 'P0001';
  end if;

  update public.delivery_challans dc
     set status = case when not exists (select 1 from public.dc_line_items x
                                         where x.delivery_challan_id = dc.id and coalesce(x.returned_qty, 0) < coalesce(x.sent_qty, 0))
                       then 'closed' else 'partially_returned' end
   where dc.id = p_dc_id;

  update public.process_orders po
     set status = case
           when not exists (
             select 1 from public.process_order_lines x
              where x.process_order_id = po.id
                and coalesce((select sum(y.sent_qty) from public.dc_line_items y
                                join public.delivery_challans z on z.id = y.delivery_challan_id
                               where y.process_order_line_id = x.id and z.status not in ('draft', 'cancelled')), 0) < coalesce(x.sent_qty, 0))
            and not exists (
             select 1 from public.delivery_challans z where z.process_order_id = po.id and z.status in ('issued', 'partially_returned'))
           then 'received' else 'partially_received' end
   where po.id = o.id;

  if v_bill > 0 then
    insert into public.payables
      (master_vendor_id, process_order_id, dc_receipt_id, bill_no, bill_date, currency_code, amount, tax_amount, total_amount,
       match_status, status, location_id, notes)
    values
      (o.vendor_id, o.id, v_receipt, nullif(btrim(coalesce(p_header->>'vendor_dc_no', '')), ''), v_date,
       coalesce(o.currency_code, 'INR'), v_bill, 0, v_bill,
       case when v_excess_note is null then 'matched' else 'exception' end, 'draft', d.location_id,
       'Job work ' || coalesce(o.process_type, '') || ' · ' || coalesce(o.code, '') || ' · DC ' || coalesce(d.code, '')
         || case when v_excess_note is null then '' else ' · EXCESS PROCESS LOSS — check before paying: ' || v_excess_note end)
    returning id into v_pay;
    update public.dc_receipts set payable_id = v_pay where id = v_receipt;
  end if;

  return v_receipt;
end;
$function$;
revoke all on function public.process_receipt_post(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.process_receipt_post(uuid, jsonb, jsonb) to authenticated;

-- ── processing_qc_decide ─────────────────────────────────────────────────────────────────────────
-- p_decision = { status: 'passed' | 'failed', store_id?, bin_id?, bins?: [{bin_id, rolls, net_kg}],
--                action?: 'rejection' | 'replacement', reason? }  — the shape of knitting_qc_decide (0882).
create or replace function public.processing_qc_decide(p_receipt_line_id uuid, p_decision jsonb)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  l  record;
  k  record;
  o  record;
  dl record;
  r  record;
  v_status text := lower(nullif(btrim(coalesce(p_decision->>'status', '')), ''));
  v_action text := lower(nullif(btrim(coalesce(p_decision->>'action', '')), ''));
  v_reason text := nullif(upper(btrim(coalesce(p_decision->>'reason', ''))), '');
  v_name text;
  v_lot text;
  v_rate numeric;
  v_amt numeric;
  v_pay record;
  v_new uuid;
  v_have numeric;
  v_by text;
  v_vr uuid;
  v_dn uuid;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to decide QC' using errcode = '42501';
  end if;
  select * into l from public.dc_receipt_lines where id = p_receipt_line_id for update;
  if not found then
    raise exception 'Receipt line not found' using errcode = 'P0002';
  end if;
  select * into k from public.dc_receipts where id = l.receipt_id;
  select * into o from public.process_orders where id = k.process_order_id for update;
  select * into dl from public.dc_line_items where id = l.dc_line_id;
  v_name := coalesce(dl.description, 'This fabric');
  v_lot := nullif(upper(btrim(coalesce(dl.lot_no, ''))), '');
  if not public.is_current_location(k.location_id) then
    raise exception 'QC is decided in the unit the fabric was received into — switch unit in the top bar first' using errcode = '42501';
  end if;
  if o.status in ('closed', 'cancelled') then
    raise exception 'Delivery % is %: QC can no longer be decided on its fabric', coalesce(o.code, ''), o.status using errcode = 'P0001';
  end if;
  select coalesce(rate, 0) into v_rate from public.process_order_lines where id = l.process_order_line_id;
  v_amt := case when l.process_order_line_id is null then 0 else round(l.input_used_qty * coalesce(v_rate, 0), 2) end;

  if v_status = 'passed' then
    if l.qc_status <> 'pending' then
      raise exception '%: QC is already decided (%)', v_name, l.qc_status using errcode = 'P0001';
    end if;
    perform public.processing_receipt_stock_in(l.id, coalesce(nullif(p_decision->>'store_id', '')::uuid, l.store_id),
                                               nullif(p_decision->>'bin_id', '')::uuid, p_decision->'bins', current_date,
                                               'Processed fabric from ' || coalesce(o.code, '') || ' · QC passed');
    update public.dc_receipt_lines
       set qc_status = 'passed', qc_decided_at = now(), qc_decided_by = auth.uid()
     where id = l.id;

    -- The bill (used × rate, as the receipt bills): onto the receipt's draft bill; a new bill when it has
    -- none; a separate draft bill when the receipt's own has already moved past draft.
    if v_amt > 0 then
      select * into v_pay from public.payables where id = k.payable_id;
      if v_pay.id is not null and v_pay.status = 'draft' then
        update public.payables
           set amount = round(amount + v_amt, 2), total_amount = round(total_amount + v_amt, 2)
         where id = v_pay.id;
      else
        insert into public.payables
          (master_vendor_id, process_order_id, dc_receipt_id, bill_no, bill_date, currency_code, amount, tax_amount, total_amount,
           match_status, status, location_id, notes)
        values
          (o.vendor_id, o.id, k.id, k.vendor_dc_no, current_date, coalesce(o.currency_code, 'INR'), v_amt, 0, v_amt,
           'matched', 'draft', k.location_id,
           'Job work ' || coalesce(o.process_type, '') || ' · ' || coalesce(o.code, '') || ' · GRN ' || coalesce(k.code, '') || ' · QC passed')
        returning id into v_new;
        if v_pay.id is null then
          update public.dc_receipts set payable_id = v_new where id = k.id;
        else
          update public.dc_receipt_lines set qc_payable_id = v_new where id = l.id;
        end if;
      end if;
    end if;
    return;
  end if;

  if v_status is distinct from 'failed' then
    raise exception 'QC is decided as Passed or Failed' using errcode = 'P0001';
  end if;
  if v_action is null or v_action not in ('rejection', 'replacement') then
    raise exception '%: failed fabric goes back for Rejection or Replacement — pick one', v_name using errcode = 'P0001';
  end if;
  if v_reason is null then
    raise exception '%: say why the fabric failed QC', v_name using errcode = 'P0001';
  end if;
  if l.qc_status = 'failed' then
    raise exception '%: this fabric has already failed QC', v_name using errcode = 'P0001';
  end if;

  if l.qc_status = 'passed' then
    -- A defect found after the fabric was taken in: only while every kg of it is still where it went.
    if coalesce(l.received_qty, 0) > 0 then
      for r in
        select coalesce(b.bin_id, l.bin_id) as bin_id, coalesce(b.net_kg, l.received_qty) as q
          from (select 1) one
          left join public.dc_receipt_line_bins b on b.receipt_line_id = l.id
      loop
        select coalesce(sum(case when movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in') then quantity else -quantity end), 0)
          into v_have from public.stock_ledger
         where store_id = l.store_id and item_id = l.output_item_id and bin_id is not distinct from r.bin_id and lot_no is not distinct from v_lot;
        if v_have < r.q - 0.0005 then
          v_by := public.stock_outflow_docs(l.store_id, r.bin_id, l.output_item_id, v_lot, k.created_at);
          raise exception '%: lot % has already been issued or moved (% kg left of %)%', v_name, coalesce(v_lot, '—'),
            round(v_have, 3), round(r.q, 3), coalesce(' — on ' || v_by, '') using errcode = 'P0001';
        end if;
        insert into public.stock_ledger
          (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id, note,
           lot_no, finishing_dia, knitting_dia)
        values (l.store_id, r.bin_id, l.output_item_id, 'adjust_out', r.q, current_date, k.location_id, 'dc_receipt', k.id,
                'QC failed after receipt — to the Rejection store', v_lot, dl.finishing_dia, dl.knitting_dia);
      end loop;
    end if;

    -- Its kg comes off the bill: a draft bill is reduced; a bill already past draft gets a debit note.
    if v_amt > 0 then
      select * into v_pay from public.payables where id = coalesce(l.qc_payable_id, k.payable_id);
      if v_pay.id is not null and v_pay.status = 'draft' then
        if v_pay.amount - v_amt <= 0.005 then
          update public.dc_receipts set payable_id = null where id = k.id and payable_id = v_pay.id;
          update public.dc_receipt_lines set qc_payable_id = null where id = l.id;
          delete from public.payables where id = v_pay.id;
        else
          update public.payables
             set amount = round(amount - v_amt, 2), total_amount = round(total_amount - v_amt, 2)
           where id = v_pay.id;
        end if;
      elsif v_pay.id is not null then
        insert into public.finance_notes
          (note_type, party_type, master_vendor_id, currency_code, amount, note_date, reference, reason, status)
        values
          ('debit', 'vendor', o.vendor_id, coalesce(o.currency_code, 'INR'), v_amt, current_date,
           concat_ws(' · ', 'Processing GRN ' || coalesce(k.code, ''), 'Delivery ' || coalesce(o.code, ''),
                     nullif('DC ' || coalesce(k.vendor_dc_no, ''), 'DC ')),
           'Failed QC (' || v_action || '): ' || v_name || ' ' || round(l.received_qty, 3) || ' kg — ' || v_reason, 'draft')
        returning id into v_dn;
      end if;
    end if;
  end if;

  perform public.processing_qc_put_back(l.id);
  update public.dc_receipt_lines
     set qc_status = 'failed', qc_action = v_action, qc_reason = v_reason, qc_decided_at = now(), qc_decided_by = auth.uid()
   where id = l.id;
  v_vr := public.processing_qc_send_back(l.id, v_action, v_reason);
  if v_dn is not null and v_vr is not null then
    update public.vendor_returns set debit_note_id = v_dn where id = v_vr and debit_note_id is null;
  end if;
end;
$$;
revoke all on function public.processing_qc_decide(uuid, jsonb) from public, anon;
grant execute on function public.processing_qc_decide(uuid, jsonb) to authenticated;

-- ── processing_receipt_delete — live body (0873 strict LIFO) + QC clean-up ──────────────────────
CREATE OR REPLACE FUNCTION public.processing_receipt_delete(p_receipt_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  -- 0922: what QC raised must still be undoable.
  if exists (select 1 from public.vendor_returns v where v.dc_receipt_id = p_receipt_id and v.status <> 'draft') then
    raise exception 'Cannot delete Processing GRN %. Its Rejection / Replacement DC has already gone out', coalesce(k.code, '')
      using errcode = 'P0001';
  end if;
  if exists (select 1 from public.vendor_returns v join public.finance_notes f on f.id = v.debit_note_id
              where v.dc_receipt_id = p_receipt_id and f.status <> 'draft') then
    raise exception 'Cannot delete Processing GRN %. The debit note raised at QC is no longer a draft', coalesce(k.code, '')
      using errcode = 'P0001';
  end if;
  if exists (select 1 from public.dc_receipt_lines x join public.payables p on p.id = x.qc_payable_id
              where x.receipt_id = p_receipt_id and p.status <> 'draft') then
    raise exception 'Cannot delete Processing GRN %. A bill raised at QC is no longer a draft in Payables', coalesce(k.code, '')
      using errcode = 'P0001';
  end if;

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

  -- 0922: a FAILED line already put its used kg back on the processor (processing_qc_put_back), so only
  -- passed and pending lines are undone here.
  for r in select dc_line_id, process_order_line_id, sum(input_used_qty) as used, sum(received_qty) as recv
             from public.dc_receipt_lines where receipt_id = p_receipt_id and qc_status <> 'failed' group by 1, 2 loop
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

  -- 0922: the QC paperwork — draft return lines, emptied draft DCs, draft debit notes, QC-time draft bills.
  delete from public.vendor_return_lines
   where dc_receipt_line_id in (select id from public.dc_receipt_lines where receipt_id = p_receipt_id);
  for r in select id, debit_note_id from public.vendor_returns where dc_receipt_id = p_receipt_id and status = 'draft' loop
    if not exists (select 1 from public.vendor_return_lines where vendor_return_id = r.id) then
      delete from public.vendor_returns where id = r.id;
      if r.debit_note_id is not null then
        delete from public.finance_notes where id = r.debit_note_id and status = 'draft';
      end if;
    end if;
  end loop;
  delete from public.payables
   where id in (select qc_payable_id from public.dc_receipt_lines where receipt_id = p_receipt_id and qc_payable_id is not null)
     and status = 'draft';

  if k.payable_id is not null then
    update public.dc_receipts set payable_id = null where id = p_receipt_id;
    delete from public.payables where id = k.payable_id;
  end if;
  delete from public.payables where dc_receipt_id = p_receipt_id and status = 'draft';
  delete from public.dc_receipts where id = p_receipt_id;   -- lines, their stages and bins cascade

  update public.process_orders po
     set status = case when exists (select 1 from public.dc_receipts z where z.process_order_id = po.id)
                       then 'partially_received' else 'in_process' end
   where po.id = o.id and po.status in ('partially_received', 'received');
  return k.code;
end;
$function$;
revoke all on function public.processing_receipt_delete(uuid) from public, anon;
grant execute on function public.processing_receipt_delete(uuid) to authenticated;

-- ── processing_order_close — live body + "no close while QC is pending" ──────────────────────────
CREATE OR REPLACE FUNCTION public.processing_order_close(p_order_id uuid, p_reason text)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- 0922: a pending line's fate decides what the balance at the processor is.
  if exists (select 1 from public.dc_receipt_lines x join public.dc_receipts r on r.id = x.receipt_id
              where r.process_order_id = o.id and x.qc_status = 'pending') then
    raise exception 'Fabric of % is pending QC — pass or fail it before closing', coalesce(o.code, 'this delivery') using errcode = 'P0001';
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

-- ── the linked route: every processing hop a lot took ───────────────────────────────────────────
create or replace view public.processing_route_hops
with (security_invoker = true)
as
select
  upper(btrim(dl.lot_no))                                                      as lot_no,
  row_number() over (partition by upper(btrim(dl.lot_no)), dl.item_id
                     order by d.dc_date nulls last, d.created_at, dl.sort_order)::integer as hop,
  dl.item_id,
  po.id                                                                        as order_id,
  po.code                                                                      as order_code,
  d.id                                                                         as dc_id,
  d.code                                                                       as dc_code,
  d.dc_date,
  po.location_id,
  v.name                                                                       as vendor_name,
  coalesce(
    (select string_agg(p2.name, ' → ' order by cs.sno)
       from public.process_order_chain_steps cs join public.processes p2 on p2.id = cs.process_id
      where cs.process_order_id = po.id and po.chain_type = 'multiple'),
    p.name)                                                                    as process_name,
  dl.sent_qty                                                                  as sent_kg,
  coalesce(rc.received, 0)                                                     as received_kg,
  coalesce(rc.used, 0) - coalesce(rc.received, 0)                              as loss_kg
from public.dc_line_items dl
join public.delivery_challans d on d.id = dl.delivery_challan_id
join public.process_orders po on po.id = d.process_order_id
left join public.processes p on p.id = po.process_id
left join public.master_vendors v on v.id = po.vendor_id
left join lateral (
  select sum(x.received_qty) as received, sum(x.input_used_qty) as used
    from public.dc_receipt_lines x
   where x.dc_line_id = dl.id and x.qc_status <> 'failed'
) rc on true
where d.dc_kind = 'process'
  and d.status not in ('draft', 'cancelled')
  and po.process_id is not null
  and po.process_type <> 'knitting'
  and nullif(btrim(dl.lot_no), '') is not null;

revoke all on public.processing_route_hops from public, anon;
grant select on public.processing_route_hops to authenticated;
