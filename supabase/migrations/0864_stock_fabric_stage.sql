-- 0864 · FABRIC STAGE ON STOCK — Processing Delivery Phase 1 (user 2026-11-17, spec "Dyeing &
-- Processing Delivery Module" §3, decision S1 "stamp stage on every stock move"; plan
-- doc/process/processing-delivery-plan.md).
--
-- Greige and dyed fabric are the SAME item, so until now a stock row could not say which it was —
-- and "Process Only Show" (Dyeing lists greige only; Compacting dyed only) had nothing to filter on.
-- Every stock_ledger row of a FABRIC item now carries `fabric_stage_id` (config_lookups kind
-- 'fabric_stage': GREIGE · DYED · WASH · PRINT), stamped BEFORE INSERT like the lot (0790) and the
-- owner (0802). The trigger is named to sort AFTER both, so it sees the lot already stamped.
--
-- THE RULES (`stock_stage_for`), first that answers wins:
--   1. a stage the writing function set explicitly;
--   2. a KNITTING RECEIPT coming in → GREIGE;
--   3. a PROCESSING RECEIPT coming in (`dc_receipt`, movement receipt) → the stage the order's process
--      PRODUCES: the last step of its chain, else its process (`process_orders.process_id`, 0865), whose
--      `process_fabric_stages.is_base` row names the stage it opens (Dyeing → DYED, Printing → PRINT,
--      Washing → WASH); else by process_type (dyeing / printing / washing). A process that is the base
--      of no stage (compacting, stentering, heat setting) keeps the stage of what was sent — rule 4;
--   4. a row WITH A LOT inherits the stage of the latest staged inflow of that item + lot into the same
--      store (a transfer_in looks at the store it came FROM — `counterparty_store_id`). A dyed return
--      reuses the greige lot number (0790's stamp copies the DC line's lot), so "the latest inflow in
--      this store" is what tells them apart, never the lot alone;
--   5. otherwise NULL — "Unstaged". Never guessed: an Unstaged row is shown under every process, never
--      hidden (a guess that hides stock is worse than a list that shows too much).
--
-- Only FABRIC-class items are staged (a yarn or a trim has no fabric stage). Existing rows are
-- back-filled by the same rules in the order they were written, so later rows inherit from earlier ones.
-- `fabric_stage_balances` is the per-stage balance the Processing Delivery screen reads; the existing
-- balance views are left exactly as they are.

-- The order's PROCESS and its CHAIN — read by rule 3 below, so they are created first. A processing
-- delivery names its primary process (compacting and heat setting are not process_types) and, for a
-- Multiple Process chain (spec §4.2), its steps in order: one DC, the fabric at the vendor through every
-- step, received once at the end.
alter table public.process_orders
  add column if not exists process_id uuid references public.processes(id),
  add column if not exists chain_type text not null default 'single' check (chain_type in ('single', 'multiple'));
comment on column public.process_orders.process_id is 'Processing Delivery: the primary process (0864) — Dyeing, Compacting, Heat Setting …';
comment on column public.process_orders.chain_type is 'Processing Delivery: single process, or a chain of steps at one vendor (0864).';

create table if not exists public.process_order_chain_steps (
  id               uuid primary key default gen_random_uuid(),
  process_order_id uuid not null references public.process_orders(id) on delete cascade,
  sno              integer not null,
  process_id       uuid not null references public.processes(id),
  loss_pct         numeric(5,2) not null default 0 check (loss_pct >= 0 and loss_pct < 100),
  unique (process_order_id, sno)
);
comment on table public.process_order_chain_steps is 'A Multiple Process delivery''s steps, in order (0864) — the GRN receives at the last step''s stage; allowed loss compounds.';
alter table public.process_order_chain_steps enable row level security;
drop policy if exists pocs_select on public.process_order_chain_steps;
-- A detail table follows its document's unit (AGENTS.md "Locations": lv_<owner>(fk)).
create policy pocs_select on public.process_order_chain_steps for select to authenticated
  using (public.has_permission('stores', 'view') and public.lv_process_orders(process_order_id));
drop policy if exists pocs_write on public.process_order_chain_steps;
create policy pocs_write on public.process_order_chain_steps for all to authenticated
  using ((public.has_permission('stores', 'edit') or public.has_permission('stores', 'create')) and public.lv_process_orders(process_order_id))
  with check ((public.has_permission('stores', 'edit') or public.has_permission('stores', 'create')) and public.lv_process_orders(process_order_id));
grant select, insert, update, delete on public.process_order_chain_steps to authenticated;

alter table public.stock_ledger
  add column if not exists fabric_stage_id uuid references public.config_lookups(id);
comment on column public.stock_ledger.fabric_stage_id is
  'Fabric stage of this movement (0864) — GREIGE / DYED / WASH / PRINT; null = Unstaged (or not a fabric).';
create index if not exists idx_stock_ledger_item_lot_stage on public.stock_ledger(item_id, lot_no, store_id) where fabric_stage_id is not null;

-- The stage a fabric_stage CODE names (the stage rows are seeded by code: grey, dyed, WASH, PRINT).
create or replace function public.fabric_stage_id_of(p_code text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select id from public.config_lookups where kind = 'fabric_stage' and lower(code) = lower(p_code) limit 1
$function$;
revoke all on function public.fabric_stage_id_of(text) from public, anon, authenticated;

create or replace function public.is_fabric_item(p_item_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.items i
      join public.categories c on c.id = i.category_id
      join public.config_lookups l on l.id = c.item_class_id and l.code = 'FABRIC'
     where i.id = p_item_id)
$function$;
revoke all on function public.is_fabric_item(uuid) from public, anon, authenticated;

-- The stage a process PRODUCES — the stage it is the base (entry step) of; null = it keeps its input's.
create or replace function public.process_output_stage(p_process_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $function$
  select s.stage_id from public.process_fabric_stages s where s.process_id = p_process_id and s.is_base limit 1
$function$;
revoke all on function public.process_output_stage(uuid) from public, anon, authenticated;

-- The stage one ledger row should carry (rules 2–5). `p_before` bounds the inheritance look-up to rows
-- written earlier — the trigger passes now(); the back-fill passes the row's own created_at.
create or replace function public.stock_stage_for(
  p_item_id uuid, p_store_id uuid, p_counterparty uuid, p_lot text, p_movement text,
  p_ref_type text, p_ref_id uuid, p_before timestamptz, p_self uuid default null)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_stage uuid;
  v_ptype text;
  v_proc  uuid;
  v_order uuid;
  v_look  uuid := case when p_movement = 'transfer_in' then coalesce(p_counterparty, p_store_id) else p_store_id end;
begin
  if not public.is_fabric_item(p_item_id) then
    return null;
  end if;
  -- 2. knitted fabric in
  if p_ref_type = 'knitting_receipt' and p_movement = 'receipt' then
    return public.fabric_stage_id_of('grey');
  end if;
  -- 3. processed fabric in
  if p_ref_type = 'dc_receipt' and p_movement = 'receipt' then
    select po.id, po.process_type, po.process_id into v_order, v_ptype, v_proc
      from public.dc_receipts r join public.process_orders po on po.id = r.process_order_id
     where r.id = p_ref_id;
    -- A chain's stage: the deepest stage any of its steps opens, walking back from the last step.
    select public.process_output_stage(s.process_id) into v_stage
      from public.process_order_chain_steps s
     where s.process_order_id = v_order and public.process_output_stage(s.process_id) is not null
     order by s.sno desc limit 1;
    v_stage := coalesce(v_stage, public.process_output_stage(v_proc),
                        case v_ptype when 'dyeing' then public.fabric_stage_id_of('dyed')
                                     when 'printing' then public.fabric_stage_id_of('PRINT')
                                     when 'washing' then public.fabric_stage_id_of('WASH') end);
    if v_stage is not null then
      return v_stage;
    end if;
  end if;
  -- 4. inherit through the lot, in this store (or the store it came from)
  if p_lot is not null then
    select l.fabric_stage_id into v_stage
      from public.stock_ledger l
     where l.item_id = p_item_id and l.lot_no = p_lot and l.store_id = v_look
       and l.fabric_stage_id is not null
       and l.movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in')
       and l.created_at <= p_before
       and (p_self is null or l.id <> p_self)
     order by l.created_at desc
     limit 1;
    if v_stage is null and p_ref_type = 'dc_receipt' then
      -- a finishing return whose lot never sat in this store: the stage it was sent at
      select l.fabric_stage_id into v_stage
        from public.stock_ledger l
       where l.item_id = p_item_id and l.lot_no = p_lot and l.fabric_stage_id is not null
         and l.created_at <= p_before and (p_self is null or l.id <> p_self)
       order by l.created_at desc limit 1;
    end if;
  end if;
  return v_stage;   -- 5. Unstaged
end;
$function$;
revoke all on function public.stock_stage_for(uuid, uuid, uuid, text, text, text, uuid, timestamptz, uuid) from public, anon, authenticated;

create or replace function public.stamp_stock_stage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.fabric_stage_id is null then
    new.fabric_stage_id := public.stock_stage_for(new.item_id, new.store_id, new.counterparty_store_id, new.lot_no,
                                                  new.movement_type, new.reference_type, new.reference_id, now());
  end if;
  return new;
end;
$function$;
revoke all on function public.stamp_stock_stage() from public, anon, authenticated;
-- "trg_stamp_stock_stage" sorts after trg_stamp_stock_lot / _owner: the lot is already stamped.
drop trigger if exists trg_stamp_stock_stage on public.stock_ledger;
create trigger trg_stamp_stock_stage before insert on public.stock_ledger
  for each row execute function public.stamp_stock_stage();

-- Back-fill, oldest first, so a later row inherits from the earlier one it follows.
do $$
declare
  r record;
  v uuid;
begin
  for r in select * from public.stock_ledger where fabric_stage_id is null order by created_at, id loop
    v := public.stock_stage_for(r.item_id, r.store_id, r.counterparty_store_id, r.lot_no, r.movement_type,
                                r.reference_type, r.reference_id, r.created_at, r.id);
    if v is not null then
      update public.stock_ledger set fabric_stage_id = v where id = r.id;
    end if;
  end loop;
end $$;

-- The per-stage balance the Processing Delivery reads: store · bin · item · lot · owner · STAGE.
create or replace view public.fabric_stage_balances
with (security_invoker = true) as
select l.location_id, l.store_id, l.bin_id, l.item_id, l.lot_no, l.garment_order_id, l.iwo_id, l.fabric_stage_id,
       sum(case when l.movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in') then l.quantity else -l.quantity end) as qty,
       min(l.txn_date) filter (where l.movement_type in ('receipt', 'return', 'transfer_in', 'adjust_in')) as first_in
  from public.stock_ledger l
  join public.items i on i.id = l.item_id
  join public.categories c on c.id = i.category_id
  join public.config_lookups k on k.id = c.item_class_id and k.code = 'FABRIC'
 group by l.location_id, l.store_id, l.bin_id, l.item_id, l.lot_no, l.garment_order_id, l.iwo_id, l.fabric_stage_id;
comment on view public.fabric_stage_balances is
  'Fabric stock by store · bin · lot · owner · fabric stage (0864) — the Processing Delivery''s "Process Only Show". Read through the caller''s RLS.';
grant select on public.fabric_stage_balances to authenticated;
