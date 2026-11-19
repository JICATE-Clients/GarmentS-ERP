-- 0906 · KNITTING REPLACEMENT DC CLOSES ITSELF ON THE NEXT RECEIPT (user 2026-11-19).
--
-- 0882 sends failed knitted fabric back on a draft vendor_returns DC; dc_kind 'replacement' means
-- the knitter re-knits and sends it again against the SAME knitting order. Once dispatched the DC
-- reads 'returned' and waits. Purchase closes its Replacement DC through a Replacement GRN; a
-- knitting re-delivery is just the next Fabric Receipt, so until now the DC stayed outstanding forever.
--
-- Rule: when a fabric line of a knitting receipt counts as received (qc_status passed OR pending —
-- the same "received" as 0882), its kg fills the open knitting Replacement DCs of the SAME knitting
-- programme line (knit_fabric_id), oldest DC first: vendor_return_lines.replacement_qty += kg, up to
-- each line's return_qty. A DC whose 'replace' lines are all covered becomes 'replaced'.
-- The receipt's own stock, yarn and bill are untouched — this only bookkeeps the DC.
--
-- Reversal: if that line later fails QC, is deleted, or its receipt is reversed by delete / edit
-- (0892 knitting_receipt_reverse deletes the receipt; its lines cascade), the fill is taken back and a
-- 'replaced' DC returns to 'returned'. Each fill is recorded in knitting_replacement_fills so the
-- take-back is exact.
--
-- WHY TRIGGERS, NOT ANOTHER RE-CREATE of knitting_receipt_post / knitting_receipt_reverse: those
-- bodies are being re-created by three sessions today (0881, 0882, 0892, 0896). A trigger on
-- knitting_receipt_fabrics fires for every path that inserts, re-decides or deletes a line — post,
-- QC decide, edit, delete — and survives the next re-create of any of them untouched.
--   AFTER INSERT                → fill when the line is passed / pending
--   AFTER UPDATE OF qc_status   → fill on pending/passed, take back on failed
--   BEFORE DELETE               → take back (runs before the fills cascade away)

create table if not exists public.knitting_replacement_fills (
  id uuid primary key default gen_random_uuid(),
  receipt_fabric_id uuid not null references public.knitting_receipt_fabrics(id) on delete cascade,
  vendor_return_line_id uuid not null references public.vendor_return_lines(id) on delete cascade,
  qty numeric not null check (qty > 0),
  created_at timestamptz not null default now()
);
create index if not exists knitting_replacement_fills_line_idx on public.knitting_replacement_fills (receipt_fabric_id);
create index if not exists knitting_replacement_fills_vrl_idx on public.knitting_replacement_fills (vendor_return_line_id);
alter table public.knitting_replacement_fills enable row level security;
-- location-scope: follows knitting_receipts.location_id through its receipt line. Writes: the trigger only.
drop policy if exists knitting_replacement_fills_read on public.knitting_replacement_fills;
create policy knitting_replacement_fills_read on public.knitting_replacement_fills for select to authenticated
  using ((select public.has_permission('stores', 'view')) and exists (
    select 1 from public.knitting_receipt_fabrics f join public.knitting_receipts r on r.id = f.receipt_id
     where f.id = knitting_replacement_fills.receipt_fabric_id and public.is_current_location(r.location_id)));

-- Take back every fill a line made.
create or replace function public.knitting_replacement_unfill(p_line uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  f record;
begin
  for f in select x.id, x.vendor_return_line_id, x.qty, vl.vendor_return_id
             from public.knitting_replacement_fills x
             join public.vendor_return_lines vl on vl.id = x.vendor_return_line_id
            where x.receipt_fabric_id = p_line loop
    update public.vendor_return_lines
       set replacement_qty = greatest(coalesce(replacement_qty, 0) - f.qty, 0)
     where id = f.vendor_return_line_id;
    update public.vendor_returns set status = 'returned' where id = f.vendor_return_id and status = 'replaced';
    delete from public.knitting_replacement_fills where id = f.id;
  end loop;
end;
$$;
revoke all on function public.knitting_replacement_unfill(uuid) from public, anon, authenticated;

-- Fill the open Replacement DCs of this line's programme line with its kg, oldest first.
create or replace function public.knitting_replacement_fill(p_line uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  l  record;
  d  record;
  v_left numeric;
  v_take numeric;
  v_vrs uuid[] := '{}';
begin
  select * into l from public.knitting_receipt_fabrics where id = p_line;
  if not found or l.qc_status not in ('passed', 'pending') then
    return;
  end if;
  if exists (select 1 from public.knitting_replacement_fills where receipt_fabric_id = l.id) then
    return;   -- already counted (pending → passed is the same kg)
  end if;
  v_left := l.net_kg;
  for d in
    select vl.id, vl.vendor_return_id, vl.return_qty - coalesce(vl.replacement_qty, 0) as owed
      from public.vendor_return_lines vl
      join public.vendor_returns vr on vr.id = vl.vendor_return_id
      join public.knitting_receipt_fabrics src on src.id = vl.knitting_receipt_fabric_id
     where vr.dc_kind = 'replacement' and vr.status = 'returned'
       and coalesce(vl.rejection_action, 'replace') = 'replace'
       and src.knit_fabric_id = l.knit_fabric_id
       and src.id <> l.id
       and vl.return_qty - coalesce(vl.replacement_qty, 0) > 0.0005
     order by vr.created_at, vl.sort_order
     for update of vl
  loop
    exit when v_left <= 0.0005;
    v_take := round(least(v_left, d.owed), 3);
    update public.vendor_return_lines set replacement_qty = coalesce(replacement_qty, 0) + v_take where id = d.id;
    insert into public.knitting_replacement_fills (receipt_fabric_id, vendor_return_line_id, qty) values (l.id, d.id, v_take);
    v_vrs := v_vrs || d.vendor_return_id;
    v_left := v_left - v_take;
  end loop;
  update public.vendor_returns vr set status = 'replaced'
   where vr.id = any(v_vrs) and vr.status = 'returned'
     and not exists (select 1 from public.vendor_return_lines x
                      where x.vendor_return_id = vr.id and coalesce(x.rejection_action, 'replace') = 'replace'
                        and coalesce(x.replacement_qty, 0) < x.return_qty - 0.0005);
end;
$$;
revoke all on function public.knitting_replacement_fill(uuid) from public, anon, authenticated;

create or replace function public.knitting_replacement_fill_trg()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if tg_op = 'DELETE' then
    perform public.knitting_replacement_unfill(old.id);
    return old;
  end if;
  if new.qc_status = 'failed' then
    perform public.knitting_replacement_unfill(new.id);
  else
    perform public.knitting_replacement_fill(new.id);
  end if;
  return new;
end;
$$;
revoke all on function public.knitting_replacement_fill_trg() from public, anon, authenticated;

drop trigger if exists trg_krf_replacement_fill on public.knitting_receipt_fabrics;
create trigger trg_krf_replacement_fill
  after insert or update of qc_status on public.knitting_receipt_fabrics
  for each row execute function public.knitting_replacement_fill_trg();
drop trigger if exists trg_krf_replacement_unfill on public.knitting_receipt_fabrics;
create trigger trg_krf_replacement_unfill
  before delete on public.knitting_receipt_fabrics
  for each row execute function public.knitting_replacement_fill_trg();
