-- 0882 · KNITTING FABRIC RECEIPT — QC STATUS + BIN SPLIT per fabric line (user 2026-11-19).
--
-- Process ▸ Knitting ▸ Fabric Receipt (knitting_grns → knitting_receipts → knitting_receipt_fabrics,
-- 0846) gains the two things Purchase GRN already has: a bin split per line (grn_line_bins) and a QC
-- status per line (0791 grn_qc_decide). Purchase is the precedent for both; differences are named.
--
-- BIN SPLIT. knitting_receipt_fabric_bins(receipt_fabric_id, bin_id, rolls, net_kg). A fabric line
-- may carry `bins: [{bin_id, rolls, net_kg}]`; the kg must sum to the line's net_kg (3 dp), no bin
-- twice, every bin in the chosen store. Stock goes in one stock_ledger row per bin, same lot. No
-- `bins` → today's single bin_id, unchanged. A split is only for stock that goes in: a pending or
-- failed line takes no bin, so `bins` is ignored there.
--
-- QC per line: qc_status passed | pending | failed (default passed), qc_action rejection |
-- replacement (iff failed), qc_reason (iff failed), qc_decided_at / _by.
--   PASSED  = today: stock into the bin(s), yarn drawn from the knitter by blend %, kg × rate on the
--             knitter's draft bill.
--   PENDING = 0791's rule: NO stock, NO bin, NO bill — the kg is recorded on the line only. Nothing
--             reads a pending line as stock (there is no ledger row), so it cannot go on a
--             Processing DC. knitting_qc_decide() passes it (bins picked THEN) or fails it.
--   FAILED  = no usable stock, NO bill for that kg. As in 0791 the kg sits in the unit's Rejection
--             store and goes on a draft vendor_returns DC — dc_kind 'rejection' (fabric back, the
--             order's balance reopens for re-issue or short-close) or 'replacement' (the knitter
--             re-knits and sends it again against the SAME order; no new order). The existing
--             Rejection / Replacement DC screens post it (issue out of the Rejection store).
--             A debit note (finance_notes, as grn_post) is raised ONLY when the bill carrying that kg
--             is already past draft; a draft bill is simply reduced.
--
-- YARN CONSUMPTION TIMING — booked AT RECEIPT for passed and pending, never for failed.
--   The fabric has physically left the knitter: the yarn in it is no longer in their hands, so the
--   knitter's holding (knitting_order_balance), the loss % and the close write-off must already be
--   net of it — booking it at QC would show yarn "at the knitter" that is sitting in our QC bay, and
--   a close in between would write it off as loss. If QC later FAILS the line, the draw is put back
--   (knitting_qc_yarn_back): the fabric, and the yarn in it, goes back to the knitter, and the
--   order's balance reopens by exactly that much. A line failed at receipt never draws.
--   knitting_receipt_yarns.receipt_fabric_id (new) stamps which line a draw belongs to, so the
--   put-back is exact; rows from before 0882 are matched by yarn + receipt, newest first.
--
-- "RECEIVED" FOR A KNITTING ORDER = passed + pending kg. Failed never counts — anywhere. In SQL that
--   is the gain cap below (0883's sentence, folded in here) and, through the yarn put-back, the
--   balance / loss % / close. On screen every sum of net_kg filters qc_status <> 'failed'.
--   A knitting order cannot be CLOSED while a line is pending QC (knitting_order_close): the close
--   writes off the balance, and a pending line's fate decides what that balance is.
--
-- DELETE (knitting_receipt_delete) reverses everything by the ledger as before — bins and the
--   Rejection-store kg net out per (store, bin, lot) — and also removes the line's draft
--   vendor_return lines, an emptied draft DC, a draft debit note and a QC-time draft bill. It REFUSES
--   when a Rejection/Replacement DC already went out, or a debit note / bill is past draft.
--
-- EMBEDS (AGENTS.md "A SECOND FK BREAKS EVERY EXISTING EMBED"). knitting_receipt_yarns.receipt_fabric_id,
--   knitting_receipt_fabrics.vendor_return_id / qc_payable_id and vendor_return_lines.knitting_receipt_fabric_id
--   are DELIBERATELY plain uuids with no FK: each would make its table a second junction (e.g.
--   knitting_receipts ↔ knitting_receipt_fabrics through knitting_receipt_yarns) and turn the
--   unhinted `fabrics:knitting_receipt_fabrics(...)` embeds in knitting-service.ts ambiguous.
--   They are written only by the SECURITY DEFINER functions here and cleared by the delete.
--
-- THE GAIN CAP (0881, raagam-6d) was applied at 08:35, just before this file (08:36). This file keeps its
--   check in knitting_receipt_post verbatim, adding only qc_status <> 'failed' to the "already received"
--   sum, and its app_rules / knit_max_gain_pct() DDL below is the same `if not exists` DDL — a no-op on
--   top of 0881. THIS FILE RE-CREATES knitting_receipt_post, knitting_receipt_delete and
--   knitting_order_close: any later re-create must start from the LIVE body (pg_get_functiondef).
--
-- Every function re-created here was started from its LIVE body (pg_get_functiondef, 2026-11-19).

-- ── app_rules (0883's DDL, idempotent) ───────────────────────────────────────────────────────────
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

-- ── columns ──────────────────────────────────────────────────────────────────────────────────────
alter table public.knitting_receipt_fabrics
  add column if not exists qc_status text not null default 'passed',
  add column if not exists qc_action text,
  add column if not exists qc_reason text,
  add column if not exists qc_decided_at timestamptz,
  add column if not exists qc_decided_by uuid references public.profiles(id),
  add column if not exists vendor_return_id uuid,   -- no FK: see EMBEDS above
  add column if not exists qc_payable_id uuid;      -- no FK: the draft bill a QC pass raised when the receipt's own bill had moved on
alter table public.knitting_receipt_fabrics alter column store_id drop not null;
alter table public.knitting_receipt_fabrics drop constraint if exists knitting_receipt_fabrics_qc_status_check;
alter table public.knitting_receipt_fabrics add constraint knitting_receipt_fabrics_qc_status_check
  check (qc_status in ('passed', 'pending', 'failed'));
alter table public.knitting_receipt_fabrics drop constraint if exists knitting_receipt_fabrics_qc_action_check;
alter table public.knitting_receipt_fabrics add constraint knitting_receipt_fabrics_qc_action_check
  check ((qc_status = 'failed') = (qc_action is not null) and (qc_action is null or qc_action in ('rejection', 'replacement')));
alter table public.knitting_receipt_fabrics drop constraint if exists knitting_receipt_fabrics_qc_reason_check;
alter table public.knitting_receipt_fabrics add constraint knitting_receipt_fabrics_qc_reason_check
  check (qc_status <> 'failed' or nullif(btrim(coalesce(qc_reason, '')), '') is not null);
alter table public.knitting_receipt_fabrics drop constraint if exists knitting_receipt_fabrics_store_when_passed;
alter table public.knitting_receipt_fabrics add constraint knitting_receipt_fabrics_store_when_passed
  check (qc_status <> 'passed' or store_id is not null);
create index if not exists knitting_receipt_fabrics_pending_idx on public.knitting_receipt_fabrics (receipt_id) where qc_status = 'pending';
create index if not exists knitting_receipt_fabrics_knit_fabric_idx on public.knitting_receipt_fabrics (knit_fabric_id);

alter table public.knitting_receipt_yarns add column if not exists receipt_fabric_id uuid;   -- no FK: see EMBEDS above

alter table public.vendor_returns add column if not exists knitting_grn_id uuid references public.knitting_grns(id) on delete set null;
create index if not exists vendor_returns_knitting_grn_idx on public.vendor_returns (knitting_grn_id) where knitting_grn_id is not null;
alter table public.vendor_return_lines add column if not exists knitting_receipt_fabric_id uuid;   -- no FK: see EMBEDS above

-- ── bin split ────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.knitting_receipt_fabric_bins (
  id uuid primary key default gen_random_uuid(),
  receipt_fabric_id uuid not null references public.knitting_receipt_fabrics(id) on delete cascade,
  bin_id uuid not null references public.bins(id),
  rolls integer check (rolls is null or rolls >= 0),
  net_kg numeric not null check (net_kg > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (receipt_fabric_id, bin_id)
);
create index if not exists knitting_receipt_fabric_bins_bin_idx on public.knitting_receipt_fabric_bins (bin_id);
alter table public.knitting_receipt_fabric_bins enable row level security;
-- The parent (knitting_receipt_fabrics) has a SELECT policy only — every write goes through the
-- SECURITY DEFINER functions below. Same here, and the same location predicate through the receipt.
-- location-scope: follows knitting_receipts.location_id through its parent line.
drop policy if exists knitting_receipt_fabric_bins_read on public.knitting_receipt_fabric_bins;
create policy knitting_receipt_fabric_bins_read on public.knitting_receipt_fabric_bins for select to authenticated
  using ((select public.has_permission('stores', 'view')) and exists (
    select 1 from public.knitting_receipt_fabrics f join public.knitting_receipts r on r.id = f.receipt_id
     where f.id = knitting_receipt_fabric_bins.receipt_fabric_id and public.is_current_location(r.location_id)));

-- ── helper: put a line's fabric into stock (one bin, or a split) ─────────────────────────────────
create or replace function public.knitting_fabric_stock_in(p_line uuid, p_store uuid, p_bin uuid, p_bins jsonb, p_date date, p_note text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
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
begin
  select * into l from public.knitting_receipt_fabrics where id = p_line;
  select * into k from public.knitting_receipts where id = l.receipt_id;
  select * into o from public.process_orders where id = k.process_order_id;
  select i.name into v_name from public.items i where i.id = l.fabric_item_id;
  select x.garment_order_id, x.iwo_id into v_re, v_iwo from public.knit_fabric_owner(l.knit_fabric_id) x;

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
         note, lot_no, garment_order_id, iwo_id)
      values (p_store, b.bin_id, l.fabric_item_id, 'receipt', b.net_kg, p_date, k.location_id, 'knitting_receipt', k.id,
              p_note, l.lot_no, v_re, v_iwo);
    end loop;
    update public.knitting_receipt_fabrics set store_id = p_store, bin_id = null where id = l.id;
  else
    if p_bin is not null and not exists (select 1 from public.bins x where x.id = p_bin and (x.store_id is null or x.store_id = p_store)) then
      raise exception '%: that bin is not in the chosen store', v_name using errcode = 'P0001';
    end if;
    insert into public.stock_ledger
      (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id,
       note, lot_no, garment_order_id, iwo_id)
    values (p_store, p_bin, l.fabric_item_id, 'receipt', l.net_kg, p_date, k.location_id, 'knitting_receipt', k.id,
            p_note, l.lot_no, v_re, v_iwo);
    update public.knitting_receipt_fabrics set store_id = p_store, bin_id = p_bin where id = l.id;
  end if;
end;
$$;
revoke all on function public.knitting_fabric_stock_in(uuid, uuid, uuid, jsonb, date, text) from public, anon, authenticated;

-- ── helper: put back the yarn a line drew (the fabric goes back to the knitter) ───────────────────
create or replace function public.knitting_qc_yarn_back(p_line uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  l  record;
  k  record;
  ky record;
  y  record;
  v_proc uuid;
  v_re uuid;
  v_iwo uuid;
  v_back numeric;
  v_take numeric;
begin
  select * into l from public.knitting_receipt_fabrics where id = p_line;
  select * into k from public.knitting_receipts where id = l.receipt_id;
  select id into v_proc from public.stores
   where location_id = k.location_id and store_type = 'processing' and is_active order by code limit 1;
  select x.garment_order_id, x.iwo_id into v_re, v_iwo from public.knit_fabric_owner(l.knit_fabric_id) x;

  for ky in select py.* from public.process_order_knit_yarns py where py.knit_fabric_id = l.knit_fabric_id and not py.by_vendor loop
    v_back := round(l.net_kg * ky.blend_pct / 100, 3);
    for y in select * from public.knitting_receipt_yarns
              where receipt_id = k.id and knit_yarn_id = ky.id and kind = 'used'
                and (receipt_fabric_id = l.id or receipt_fabric_id is null)
              order by (receipt_fabric_id = l.id) desc nulls last, created_at desc
              for update loop
      exit when v_back <= 0.0005;
      v_take := least(v_back, y.qty_kg);
      update public.dc_line_items set returned_qty = greatest(coalesce(returned_qty, 0) - v_take, 0) where id = y.dc_line_id;
      insert into public.stock_ledger
        (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id,
         note, lot_no, garment_order_id, iwo_id)
      values (coalesce(v_proc, (select store_id from public.stock_ledger where reference_type = 'knitting_receipt' and reference_id = k.id
                                  and item_id = y.yarn_item_id and movement_type = 'issue' limit 1)),
              null, y.yarn_item_id, 'adjust_in', round(v_take, 3), current_date, k.location_id, 'knitting_receipt', k.id,
              'QC failed on ' || coalesce(k.code, '') || ' — yarn back at the knitter', y.lot_no, v_re, v_iwo);
      if y.qty_kg - v_take <= 0.0005 then
        delete from public.knitting_receipt_yarns where id = y.id;
      else
        update public.knitting_receipt_yarns set qty_kg = round(qty_kg - v_take, 3) where id = y.id;
      end if;
      v_back := v_back - v_take;
    end loop;
  end loop;

  -- The yarn DC may have read "closed" because this fabric used up its last kg — reopen it.
  update public.delivery_challans dc
     set status = case
           when not exists (select 1 from public.dc_line_items x where x.delivery_challan_id = dc.id
                             and coalesce(x.returned_qty, 0) + coalesce(x.shortage_qty, 0) > 0.0005) then 'issued'
           when not exists (select 1 from public.dc_line_items x where x.delivery_challan_id = dc.id
                             and coalesce(x.returned_qty, 0) + coalesce(x.shortage_qty, 0) < x.sent_qty - 0.0005) then 'closed'
           else 'partially_returned' end
   where dc.id in (select x.delivery_challan_id from public.dc_line_items x
                    join public.process_order_lines pol on pol.id = x.process_order_line_id
                   where pol.process_order_id = k.process_order_id)
     and dc.status in ('issued', 'partially_returned', 'closed');
end;
$$;
revoke all on function public.knitting_qc_yarn_back(uuid) from public, anon, authenticated;

-- ── helper: failed fabric → Rejection store + a draft Rejection / Replacement DC ──────────────────
create or replace function public.knitting_qc_send_back(p_line uuid, p_action text, p_reason text)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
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

  insert into public.stock_ledger
    (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id,
     note, lot_no, garment_order_id, iwo_id)
  values (v_rej, null, l.fabric_item_id, 'receipt', l.net_kg, current_date, k.location_id, 'knitting_receipt', k.id,
          'Knitted fabric failed QC — ' || coalesce(k.code, '') || ' (' || v_kind || ')', l.lot_no, v_re, v_iwo);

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
$$;
revoke all on function public.knitting_qc_send_back(uuid, text, text) from public, anon, authenticated;

-- ── knitting_receipt_post — live body + gain cap (0883) + QC + bin split ─────────────────────────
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
  v_qc text;
  v_action text;
  v_reason text;
  v_line uuid;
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

    -- 0882: QC status of the line.
    v_qc := lower(coalesce(nullif(btrim(f->>'qc_status'), ''), 'passed'));
    if v_qc not in ('passed', 'pending', 'failed') then
      raise exception '%: QC is Passed, Pending or Failed', kf.fabric_name using errcode = 'P0001';
    end if;
    v_action := case when v_qc = 'failed' then lower(nullif(btrim(coalesce(f->>'qc_action', '')), '')) end;
    v_reason := case when v_qc = 'failed' then nullif(upper(btrim(coalesce(f->>'qc_reason', ''))), '') end;
    if v_qc = 'failed' and (v_action is null or v_action not in ('rejection', 'replacement')) then
      raise exception '%: failed fabric goes back for Rejection or Replacement — pick one', kf.fabric_name using errcode = 'P0001';
    end if;
    if v_qc = 'failed' and v_reason is null then
      raise exception '%: say why the fabric failed QC', kf.fabric_name using errcode = 'P0001';
    end if;

    -- 0883 (folded in by 0882): at most the programme + the allowed gain %, over every receipt of
    -- this line that still counts as received — a failed line never does.
    if v_qc <> 'failed' then
      select coalesce(sum(rf.net_kg), 0) into v_had from public.knitting_receipt_fabrics rf
       where rf.knit_fabric_id = kf.id and rf.qc_status <> 'failed';
      v_cap := round(coalesce(kf.programmed_kg, 0) * (1 + v_gain / 100), 3);
      if v_had + v_net > v_cap + 0.0005 then
        raise exception '%: % kg would be received against % kg programmed — at most % kg (% %% gain allowed). Check the weight.',
          kf.fabric_name || coalesce(' Fin ' || kf.finished_dia, ''), round(v_had + v_net, 3), round(kf.programmed_kg, 3), v_cap, v_gain
          using errcode = 'P0001';
      end if;
    end if;

    select x.garment_order_id, x.iwo_id into v_re, v_iwo from public.knit_fabric_owner(kf.id) x;
    v_store := case when v_qc = 'failed' then null else nullif(f->>'store_id', '')::uuid end;
    if v_qc = 'passed' and v_store is null then
      raise exception '%: pick a store of this unit to receive into', kf.fabric_name using errcode = 'P0001';
    end if;
    if v_store is not null and not exists (select 1 from public.stores s where s.id = v_store and s.location_id = o.location_id
                                            and s.store_type not in ('transit', 'processing', 'rejection')) then
      raise exception '%: pick a store of this unit to receive into', kf.fabric_name using errcode = 'P0001';
    end if;
    v_bin := case when v_qc = 'passed' then nullif(f->>'bin_id', '')::uuid end;
    v_lot := coalesce(nullif(upper(btrim(coalesce(f->>'lot_no', ''))), ''), v_code);
    v_n := v_n + 1;

    insert into public.knitting_receipt_fabrics
      (receipt_id, knit_fabric_id, fabric_item_id, rolls, net_kg, gross_kg, received_dia, store_id, bin_id, lot_no, sort_order,
       qc_status, qc_action, qc_reason, qc_decided_at, qc_decided_by)
    values (v_rcpt, kf.id, kf.fabric_item_id, nullif(f->>'rolls', '')::integer, v_net, nullif(f->>'gross_kg', '')::numeric,
            nullif(upper(btrim(coalesce(f->>'received_dia', ''))), ''), v_store, null, v_lot, v_n,
            v_qc, v_action, v_reason,
            case when v_qc = 'failed' then now() end, case when v_qc = 'failed' then auth.uid() end)
    returning id into v_line;

    if v_qc = 'passed' then
      perform public.knitting_fabric_stock_in(v_line, v_store, v_bin, f->'bins', v_date, 'Knitted fabric from ' || coalesce(o.code, ''));
      v_bill := v_bill + v_net * coalesce(kf.rate_per_kg, 0);
    end if;

    if v_qc = 'failed' then
      -- Back to the knitter: no yarn drawn, no bill, the kg waits in the Rejection store for its DC.
      perform public.knitting_qc_send_back(v_line, v_action, v_reason);
      continue;
    end if;

    -- Passed and pending both draw the yarn: the fabric has left the knitter (see header).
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
        insert into public.knitting_receipt_yarns (receipt_id, process_order_id, knit_yarn_id, yarn_item_id, dc_line_id, kind, qty_kg, lot_no, receipt_fabric_id)
        values (v_rcpt, o.id, ky.id, ky.yarn_item_id, c.dc_line_id, 'used', c.qty, c.lot_no, v_line);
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

-- ── knitting_qc_decide ───────────────────────────────────────────────────────────────────────────
create or replace function public.knitting_qc_decide(p_receipt_fabric_id uuid, p_decision jsonb)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  l  record;
  k  record;
  o  record;
  kf record;
  r  record;
  v_status text := lower(nullif(btrim(coalesce(p_decision->>'status', '')), ''));
  v_action text := lower(nullif(btrim(coalesce(p_decision->>'action', '')), ''));
  v_reason text := nullif(upper(btrim(coalesce(p_decision->>'reason', ''))), '');
  v_name text;
  v_amt numeric;
  v_pay record;
  v_new uuid;
  v_have numeric;
  v_by text;
  v_vr uuid;
  v_dn uuid;
  v_gst numeric;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to decide QC' using errcode = '42501';
  end if;
  select * into l from public.knitting_receipt_fabrics where id = p_receipt_fabric_id for update;
  if not found then
    raise exception 'Fabric line not found' using errcode = 'P0002';
  end if;
  select * into k from public.knitting_receipts where id = l.receipt_id;
  select * into o from public.process_orders where id = k.process_order_id for update;
  select pf.*, i.name as fabric_name into kf
    from public.process_order_knit_fabrics pf join public.items i on i.id = pf.fabric_item_id where pf.id = l.knit_fabric_id;
  v_name := coalesce(kf.fabric_name, 'This fabric');
  if not public.is_current_location(k.location_id) then
    raise exception 'QC is decided in the unit the fabric was received into — switch unit in the top bar first' using errcode = '42501';
  end if;
  if o.status not in ('in_process', 'partially_received') then
    raise exception 'Knitting order % is %: reopen it before deciding QC on its fabric', coalesce(o.code, ''), o.status using errcode = 'P0001';
  end if;
  v_amt := round(l.net_kg * coalesce(kf.rate_per_kg, 0), 2);
  v_gst := coalesce(o.gst_rate_pct, 0);

  if v_status = 'passed' then
    if l.qc_status <> 'pending' then
      raise exception '%: QC is already decided (%)', v_name, l.qc_status using errcode = 'P0001';
    end if;
    perform public.knitting_fabric_stock_in(l.id, coalesce(nullif(p_decision->>'store_id', '')::uuid, l.store_id),
                                            nullif(p_decision->>'bin_id', '')::uuid, p_decision->'bins', current_date,
                                            'Knitted fabric from ' || coalesce(o.code, '') || ' · QC passed');
    update public.knitting_receipt_fabrics
       set qc_status = 'passed', qc_decided_at = now(), qc_decided_by = auth.uid()
     where id = l.id;

    -- The bill: onto the receipt's draft bill; a new bill when it has none; a separate draft bill
    -- when the receipt's own has already moved past draft (it cannot be edited any more).
    if v_amt > 0 then
      select * into v_pay from public.payables where id = k.payable_id;
      if v_pay.id is not null and v_pay.status = 'draft' then
        update public.payables
           set amount = round(amount + v_amt, 2),
               tax_amount = round((amount + v_amt) * v_gst / 100, 2),
               total_amount = round(amount + v_amt, 2) + round((amount + v_amt) * v_gst / 100, 2)
         where id = v_pay.id;
      else
        insert into public.payables
          (master_vendor_id, process_order_id, bill_no, bill_date, currency_code, amount, tax_amount, total_amount,
           match_status, status, location_id, notes)
        values
          (o.vendor_id, o.id, k.vendor_dc_no, current_date, coalesce(o.currency_code, 'INR'), v_amt, round(v_amt * v_gst / 100, 2),
           v_amt + round(v_amt * v_gst / 100, 2), 'matched', 'draft', o.location_id,
           'Knitting ' || coalesce(o.code, '') || ' · receipt ' || coalesce(k.code, '') || ' · QC passed · fabric kg × rate')
        returning id into v_new;
        if v_pay.id is null then
          update public.knitting_receipts set payable_id = v_new where id = k.id;
        else
          update public.knitting_receipt_fabrics set qc_payable_id = v_new where id = l.id;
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
    for r in
      select coalesce(b.bin_id, l.bin_id) as bin_id, coalesce(b.net_kg, l.net_kg) as q
        from (select 1) one
        left join public.knitting_receipt_fabric_bins b on b.receipt_fabric_id = l.id
    loop
      select coalesce(sum(case when movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in') then quantity else -quantity end), 0)
        into v_have from public.stock_ledger
       where store_id = l.store_id and item_id = l.fabric_item_id and bin_id is not distinct from r.bin_id and lot_no is not distinct from l.lot_no;
      if v_have < r.q - 0.0005 then
        v_by := public.stock_outflow_docs(l.store_id, r.bin_id, l.fabric_item_id, l.lot_no, k.created_at);
        raise exception '%: lot % has already been issued or moved (% kg left of %)%', v_name, coalesce(l.lot_no, '—'),
          round(v_have, 3), round(r.q, 3), coalesce(' — on ' || v_by, '') using errcode = 'P0001';
      end if;
      insert into public.stock_ledger
        (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id,
         note, lot_no, garment_order_id, iwo_id)
      select l.store_id, r.bin_id, l.fabric_item_id, 'adjust_out', r.q, current_date, k.location_id, 'knitting_receipt', k.id,
             'QC failed after receipt — to the Rejection store', l.lot_no, x.garment_order_id, x.iwo_id
        from public.knit_fabric_owner(l.knit_fabric_id) x;
    end loop;

    -- Its kg comes off the bill: a draft bill is reduced; a bill already past draft gets a debit note.
    if v_amt > 0 then
      select * into v_pay from public.payables where id = coalesce(l.qc_payable_id, k.payable_id);
      if v_pay.id is not null and v_pay.status = 'draft' then
        if v_pay.amount - v_amt <= 0.005 then
          update public.knitting_receipts set payable_id = null where id = k.id and payable_id = v_pay.id;
          update public.knitting_receipt_fabrics set qc_payable_id = null where id = l.id;
          delete from public.payables where id = v_pay.id;
        else
          update public.payables
             set amount = round(amount - v_amt, 2),
                 tax_amount = round((amount - v_amt) * v_gst / 100, 2),
                 total_amount = round(amount - v_amt, 2) + round((amount - v_amt) * v_gst / 100, 2)
           where id = v_pay.id;
        end if;
      elsif v_pay.id is not null then
        insert into public.finance_notes
          (note_type, party_type, master_vendor_id, currency_code, amount, note_date, reference, reason, status)
        values
          ('debit', 'vendor', o.vendor_id, coalesce(o.currency_code, 'INR'), v_amt + round(v_amt * v_gst / 100, 2), current_date,
           concat_ws(' · ', 'Knitting GRN ' || coalesce(k.code, ''), 'KO ' || coalesce(o.code, ''),
                     nullif('DC ' || coalesce(k.vendor_dc_no, ''), 'DC ')),
           'Failed QC (' || v_action || '): ' || v_name || ' ' || round(l.net_kg, 3) || ' kg — ' || v_reason, 'draft')
        returning id into v_dn;
      end if;
    end if;
  end if;

  perform public.knitting_qc_yarn_back(l.id);
  update public.knitting_receipt_fabrics
     set qc_status = 'failed', qc_action = v_action, qc_reason = v_reason, qc_decided_at = now(), qc_decided_by = auth.uid()
   where id = l.id;
  v_vr := public.knitting_qc_send_back(l.id, v_action, v_reason);
  if v_dn is not null then
    update public.vendor_returns set debit_note_id = v_dn where id = v_vr and debit_note_id is null;
  end if;
end;
$$;
revoke all on function public.knitting_qc_decide(uuid, jsonb) from public, anon;
grant execute on function public.knitting_qc_decide(uuid, jsonb) to authenticated;

-- ── knitting_order_close — live body + "no close while QC is pending" ────────────────────────────
CREATE OR REPLACE FUNCTION public.knitting_order_close(p_order_id uuid, p_reason text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o record;
  b record;
  v_reason text := nullif(upper(btrim(coalesce(p_reason, ''))), '');
  v_pending numeric;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to close a knitting order' using errcode = '42501';
  end if;
  select * into o from public.process_orders where id = p_order_id for update;
  if not found or o.process_type <> 'knitting' or not public.is_current_location(o.location_id) then
    raise exception 'Knitting order not found in your unit' using errcode = 'P0002';
  end if;
  if o.status not in ('in_process', 'partially_received') then
    raise exception 'Knitting order % is %, not open to close', coalesce(o.code, ''), o.status using errcode = 'P0001';
  end if;
  -- 0837: no MD approval any more — an order left close_pending by the old flow closes directly.
  if exists (select 1 from public.delivery_challans d join public.dc_line_items x on x.delivery_challan_id = d.id
              where x.process_order_line_id in (select id from public.process_order_lines where process_order_id = o.id) and d.status = 'draft') then
    raise exception 'A yarn DC on this order is still a draft — dispatch or delete it first' using errcode = 'P0001';
  end if;
  -- 0882: a pending line decides what the balance is (a fail puts its yarn back at the knitter).
  select sum(f.net_kg) into v_pending
    from public.knitting_receipt_fabrics f join public.knitting_receipts r on r.id = f.receipt_id
   where r.process_order_id = o.id and f.qc_status = 'pending';
  if v_pending is not null then
    raise exception 'Knitting order %: % kg of fabric is still waiting for QC — pass or fail it before closing',
      coalesce(o.code, ''), round(v_pending, 3) using errcode = 'P0001';
  end if;
  select * into b from public.knitting_order_balance(o.id);
  if b.balance_kg > 0.0005 and v_reason is null then
    raise exception '% kg is still at the knitter — say why it is written off', round(b.balance_kg, 3) using errcode = 'P0001';
  end if;

  -- 0837 (user 2026-11-12): a close is ALWAYS direct, over the Allowed Loss % or not — the loss
  -- shows red on the receipt screen and the Knitting Analysis; the reason above is still asked for.
  update public.process_orders set close_loss_pct = b.loss_pct, close_remark = null where id = o.id;
  perform public.knitting_close_write_off(o.id, v_reason);
  return 'closed';
end;
$function$;

-- ── knitting_receipt_delete — live body + bins / QC clean-up ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.knitting_receipt_delete(p_receipt_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  k  record;
  o  record;
  r  record;
  v_have numeric;
  v_by text;
  v_vrs uuid[];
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
  -- 0882: what a QC decision raised must still be undoable.
  if exists (select 1 from public.knitting_receipt_fabrics f join public.payables p on p.id = f.qc_payable_id
              where f.receipt_id = k.id and p.status <> 'draft') then
    raise exception 'The bill raised when QC passed fabric on % is no longer a draft in Payables — it cannot be deleted', coalesce(k.code, 'this receipt')
      using errcode = 'P0001';
  end if;
  select array_agg(distinct f.vendor_return_id) into v_vrs
    from public.knitting_receipt_fabrics f where f.receipt_id = k.id and f.vendor_return_id is not null;
  if exists (select 1 from public.vendor_returns vr where vr.id = any(coalesce(v_vrs, '{}')) and vr.status <> 'draft') then
    raise exception 'Fabric that failed QC on % has already gone back on Rejection/Replacement DC % — it cannot be deleted',
      coalesce(k.code, 'this receipt'),
      (select string_agg(coalesce(code, '—'), ', ') from public.vendor_returns where id = any(v_vrs) and status <> 'draft')
      using errcode = 'P0001';
  end if;
  if exists (select 1 from public.vendor_returns vr join public.finance_notes n on n.id = vr.debit_note_id
              where vr.id = any(coalesce(v_vrs, '{}')) and n.status <> 'draft') then
    raise exception 'The debit note raised for fabric that failed QC on % is no longer a draft — it cannot be deleted', coalesce(k.code, 'this receipt')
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
