-- 0875 · RATE CARD LOCK, STEP 1 — EVERY ORDER RATE KNOWS THE CARD LINE IT CAME FROM
-- (user 2026-11-19; plan doc/process/rate-confirmation-plan.md Phase 5, decisions R1–R3 locked).
--
-- Before this a Knitting Order fabric line (`rate_per_kg`) and a processing line (`rate`) COPIED the
-- confirmed rate as a bare number. Past DCs were therefore already pinned to the old rate, but
-- nothing could say which Rate Confirmation a DC used — so "this card is used on DC-0021" (the lock,
-- step 2) had nothing to stand on.
--
-- `rate_line_id` on both line tables is that link. It is DERIVED, by one trigger, not passed in by
-- the screens: three writers set these rates (knitting_order_save, knitting_order_save_issued,
-- processing_draft_replace — each patched by several sessions) plus data-io, and a link that every
-- writer had to remember is a link one of them forgets. The rule is the screens' own fill rule
-- (`confirmedRateFor` & co. in rate-confirmation-types.ts), stated once in SQL:
--
--   the card line IN FORCE today for the order's vendor and the line's key — a "this order" card
--   for the line's RE winning over a general one — and ONLY IF the line's rate equals its Basic Rate.
--
-- A rate typed over (D3, amber on the KO) does not equal it → no link: that rate did not come from a
-- card. The link is (re)computed only when the rate, the key, the RE or the order's vendor changes, so
-- a later revision never re-points an old line that nobody touched — the past stays pinned.
--
-- Keys: knitting fabric → the fabric item's CATEGORY (pricing mode 'category'); a processing line →
-- its SHADE GROUP when it has one (dyeing, 'shade'), else its PROCESS ('process'). Yarn lines of a
-- Knitting Order carry no card rate and are skipped.
--
-- `on delete set null` for now: today's card save rewrites its lines, and a draft KO's link must not
-- make an unused card unsaveable. Step 2 replaces that save and adds the lock.
--
-- BACKFILL by the same rule, evaluated today. Exact today because no card has been revised yet
-- (3 cards, all confirmed 2026-11-18): the card in force today is the card in force when they were filled.

alter table public.process_order_knit_fabrics
  add column if not exists rate_line_id uuid references public.process_rate_confirmation_lines(id) on delete set null;
alter table public.process_order_lines
  add column if not exists rate_line_id uuid references public.process_rate_confirmation_lines(id) on delete set null;
create index if not exists idx_pokf_rate_line on public.process_order_knit_fabrics(rate_line_id) where rate_line_id is not null;
create index if not exists idx_pol_rate_line on public.process_order_lines(rate_line_id) where rate_line_id is not null;
comment on column public.process_order_knit_fabrics.rate_line_id is
  'The Rate Confirmation line this Basic Rate came from (0875, derived by trigger); null = typed over, or no card.';
comment on column public.process_order_lines.rate_line_id is
  'The Rate Confirmation line this rate came from (0875, derived by trigger); null = typed over, or no card.';

-- The one rule. Mirrors knitting_/dyeing_/process_confirmed_rates + confirmedRateFor (this-order first).
create or replace function public.rate_card_line_for(
  p_vendor uuid, p_mode text, p_key uuid, p_shade text, p_re uuid, p_rate numeric, p_on date default current_date)
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $function$
  select case when abs(x.basic_rate - coalesce(p_rate, -1)) < 0.005 then x.id end
    from (
      select l.id, l.basic_rate
        from public.process_rate_confirmations c
        join public.process_rate_confirmation_lines l on l.confirmation_id = c.id
       where p_vendor is not null
         and c.vendor_id = p_vendor
         and c.pricing_mode = p_mode
         and case p_mode when 'category' then l.category_id = p_key
                         when 'process'  then l.process_id = p_key
                         else l.shade_group = p_shade end
         and c.confirmed_on <= p_on
         and (c.validity = 'until_further_notice'
              or (c.validity = 'this_order' and c.sales_order_id = p_re)
              or (c.validity = 'until_date' and c.valid_until >= p_on))
       order by (c.sales_order_id is not null) desc, c.confirmed_on desc, c.created_at desc
       limit 1
    ) x;
$function$;
revoke all on function public.rate_card_line_for(uuid, text, uuid, text, uuid, numeric, date) from public, anon, authenticated;

-- Knitting fabric lines.
create or replace function public.trg_pokf_rate_line()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if tg_op = 'UPDATE'
     and new.rate_per_kg is not distinct from old.rate_per_kg
     and new.fabric_item_id is not distinct from old.fabric_item_id
     and new.sales_order_id is not distinct from old.sales_order_id
     and new.rate_line_id is not distinct from old.rate_line_id then
    return new;   -- nothing that prices the line changed: keep its link (the past stays pinned)
  end if;
  new.rate_line_id := public.rate_card_line_for(
    (select o.vendor_id from public.process_orders o where o.id = new.process_order_id),
    'category', (select i.category_id from public.items i where i.id = new.fabric_item_id), null,
    new.sales_order_id, new.rate_per_kg);
  return new;
end;
$function$;
drop trigger if exists trg_pokf_rate_line on public.process_order_knit_fabrics;
create trigger trg_pokf_rate_line before insert or update on public.process_order_knit_fabrics
  for each row execute function public.trg_pokf_rate_line();

-- Processing lines (dyeing = shade group, finishing = process). Knitting yarn lines are skipped.
create or replace function public.trg_pol_rate_line()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o record;
begin
  if tg_op = 'UPDATE'
     and new.rate is not distinct from old.rate
     and new.shade_group is not distinct from old.shade_group
     and new.process_id is not distinct from old.process_id
     and new.sales_order_id is not distinct from old.sales_order_id
     and new.rate_line_id is not distinct from old.rate_line_id then
    return new;
  end if;
  select vendor_id, process_type, sales_order_id into o from public.process_orders where id = new.process_order_id;
  if o.process_type = 'knitting' or (new.shade_group is null and new.process_id is null) then
    new.rate_line_id := null;
    return new;
  end if;
  new.rate_line_id := public.rate_card_line_for(
    o.vendor_id,
    case when new.shade_group is not null then 'shade' else 'process' end,
    case when new.shade_group is null then new.process_id end,
    new.shade_group,
    coalesce(new.sales_order_id, o.sales_order_id), new.rate);
  return new;
end;
$function$;
drop trigger if exists trg_pol_rate_line on public.process_order_lines;
create trigger trg_pol_rate_line before insert or update on public.process_order_lines
  for each row execute function public.trg_pol_rate_line();

-- A changed vendor re-prices nothing by itself, but its lines' links belong to the OLD vendor's card:
-- recompute every line of the order against the new vendor (the backfill's statements, one order).
create or replace function public.trg_po_vendor_rate_lines()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  update public.process_order_knit_fabrics f
     set rate_line_id = public.rate_card_line_for(new.vendor_id, 'category', i.category_id, null, f.sales_order_id, f.rate_per_kg)
    from public.items i
   where f.process_order_id = new.id and i.id = f.fabric_item_id;
  if new.process_type <> 'knitting' then
    update public.process_order_lines l
       set rate_line_id = public.rate_card_line_for(
             new.vendor_id,
             case when l.shade_group is not null then 'shade' else 'process' end,
             case when l.shade_group is null then l.process_id end,
             l.shade_group, coalesce(l.sales_order_id, new.sales_order_id), l.rate)
     where l.process_order_id = new.id and (l.shade_group is not null or l.process_id is not null);
  end if;
  return null;
end;
$function$;
drop trigger if exists trg_po_vendor_rate_lines on public.process_orders;
create trigger trg_po_vendor_rate_lines after update of vendor_id on public.process_orders
  for each row when (new.vendor_id is distinct from old.vendor_id)
  execute function public.trg_po_vendor_rate_lines();

revoke all on function public.trg_pokf_rate_line() from public, anon, authenticated;
revoke all on function public.trg_pol_rate_line() from public, anon, authenticated;
revoke all on function public.trg_po_vendor_rate_lines() from public, anon, authenticated;

-- Backfill: the same rule, through the triggers' own computation.
update public.process_order_knit_fabrics f
   set rate_line_id = public.rate_card_line_for(o.vendor_id, 'category', i.category_id, null, f.sales_order_id, f.rate_per_kg)
  from public.process_orders o, public.items i
 where o.id = f.process_order_id and i.id = f.fabric_item_id;
update public.process_order_lines l
   set rate_line_id = public.rate_card_line_for(
         o.vendor_id,
         case when l.shade_group is not null then 'shade' else 'process' end,
         case when l.shade_group is null then l.process_id end,
         l.shade_group, coalesce(l.sales_order_id, o.sales_order_id), l.rate)
  from public.process_orders o
 where o.id = l.process_order_id and o.process_type <> 'knitting'
   and (l.shade_group is not null or l.process_id is not null);
