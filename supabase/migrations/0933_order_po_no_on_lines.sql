-- 0933 — THE BUYER PO NUMBER MOVES ONTO THE QUANTITIES LINES (client 2026-11-25).
--
-- Order Entry's header PO No field is withdrawn: buyers issue different PO
-- numbers for different lots of one order, so every Quantities line now names
-- its own (a required cell), and the Multi Order switch that used to reveal
-- that column is gone. The header's `po_no` COLUMN stays, as a cache the save
-- writes from the lines (`orderPoNos`, lib/orders/po-no.ts): every distinct
-- line PO in line order, joined by ", ". About 40 queues, reports and sheets
-- read it and keep working unchanged.
--
-- This migration makes the stored orders look like the new rule already held:
--
--   1. A line with no PO of its own inherited the header's (`resolveRowPoNo`).
--      That inheritance is now written down: blank line PO = the header's PO.
--      On the day: 37 orders, 46 lines, 30 blank, all 30 fillable.
--   2. The header is rewritten to the cache value, so the first save of an
--      order after this changes nothing it did not touch. That matters on an
--      amending order, where the header patch is narrowed to the open columns.
--
-- The lock trigger is stood down around both writes, as 0674 did: this restates
-- a value the order already meant. It does not change what was approved.
-- `multi_order` is left as stored. Nothing reads it any more.

alter table public.garment_order_amendment_quantities disable trigger trg_order_lock;
update public.garment_order_amendment_quantities q
   set po_no = trim(a.po_no)
  from public.garment_order_amendments a
 where a.id = q.amendment_id
   and coalesce(trim(q.po_no), '') = ''
   and coalesce(trim(a.po_no), '') <> '';
alter table public.garment_order_amendment_quantities enable trigger trg_order_lock;

-- THE HEADER VALUES THIS REWRITES ARE KEPT. On the day 7 headers change: six
-- are only re-punctuated ("A & B" -> "A, B"), but one open order's header PO
-- appears on none of its lines, and the rewrite would otherwise erase a value
-- an operator typed. RLS on with no policy: readable by the service role only.
create table if not exists public.po_no_header_backup_0933 (
  amendment_id uuid primary key,
  old_po_no    text,
  saved_at     timestamptz not null default now()
);
alter table public.po_no_header_backup_0933 enable row level security;
revoke all on public.po_no_header_backup_0933 from anon, authenticated;

alter table public.garment_order_amendments disable trigger trg_order_lock;
with firsts as (
  select amendment_id, trim(po_no) as po, min(sno) as first_sno
    from public.garment_order_amendment_quantities
   where coalesce(trim(po_no), '') <> ''
   group by amendment_id, trim(po_no)
), joined as (
  select amendment_id, string_agg(po, ', ' order by first_sno, po) as pos
    from firsts
   group by amendment_id
)
insert into public.po_no_header_backup_0933 (amendment_id, old_po_no)
select a.id, a.po_no
  from public.garment_order_amendments a
  join joined j on j.amendment_id = a.id
 where a.po_no is distinct from j.pos
on conflict (amendment_id) do nothing;

with firsts as (
  select amendment_id, trim(po_no) as po, min(sno) as first_sno
    from public.garment_order_amendment_quantities
   where coalesce(trim(po_no), '') <> ''
   group by amendment_id, trim(po_no)
), joined as (
  select amendment_id, string_agg(po, ', ' order by first_sno, po) as pos
    from firsts
   group by amendment_id
)
update public.garment_order_amendments a
   set po_no = j.pos
  from joined j
 where j.amendment_id = a.id
   and a.po_no is distinct from j.pos;
alter table public.garment_order_amendments enable trigger trg_order_lock;

comment on column public.garment_order_amendments.po_no is
  'CACHE since 0933: the distinct po_no of this order''s quantity lines, in line order, joined by ", ". Written by the save (orderPoNos); never typed. Null only on a draft with no line PO yet.';
comment on column public.garment_order_amendment_quantities.po_no is
  'The buyer PO this destination line belongs to. Required on every line of a finished order since 0933; the header po_no is derived from these.';
