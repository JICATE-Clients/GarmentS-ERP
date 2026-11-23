-- 0860 · COLOUR-WISE DYEING RATES — shade groups and the dyeing order line (spec "Rate Confirmation
-- & Over-Budget Approval System" Phase 3 / §5, user 2026-11-17; plan doc/process/rate-confirmation-plan.md).
--
-- Dyeing is priced by how DEEP the colour is, not by the fabric: a dyer quotes per SHADE GROUP
-- (0859's `process_rate_confirmation_lines.shade_group`). This migration gives each colour its group
-- and gives a dyeing order line its colour, so the rate can be found:
--
--   colour (fabric_color) → its shade group (colour_shade_groups) → the dyer's confirmed rate
--   for that group in force today (dyeing_confirmed_rates) → the line's Rate.
--
-- WHY A TABLE OF ITS OWN, NOT A COLUMN ON THE COLOUR MASTER. The colour list is `config_lookups`
-- kind 'fabric_color' — the one table behind ~20 unrelated lookups (stages, expense heads, assortment
-- types …) and their one generic screen. A `shade_group` column there would sit empty on every other
-- kind. So: `colour_shade_groups (colour_id → shade_group)`, one row per colour, kept on Process ▸
-- Rate Confirmation ▸ Colour Shade Groups. A colour with no row has no group — its dyeing line is
-- typed by hand and says why, never guessed (the spec's own SQL defaulted every colour to
-- 'Light/Pastels'; a defaulted shade prices a navy at the light rate).
--
-- D4 — the five groups: white_bleach · light_pastels · medium_brights · dark_extra_dark ·
-- special_melange (the same codes 0859 allows on a rate line).

create table if not exists public.colour_shade_groups (
  colour_id   uuid primary key references public.config_lookups(id) on delete cascade,
  shade_group text not null check (shade_group in ('white_bleach', 'light_pastels', 'medium_brights', 'dark_extra_dark', 'special_melange')),
  updated_by  uuid default auth.uid() references public.profiles(id),
  updated_at  timestamptz not null default now()
);
comment on table public.colour_shade_groups is
  'Dyeing shade group of each fabric colour (0860) — how a Colour-wise rate confirmation prices a dyeing line.';

alter table public.colour_shade_groups enable row level security;
-- Anyone who can see a dyeing order may see which group its colour is in.
drop policy if exists csg_select on public.colour_shade_groups;
create policy csg_select on public.colour_shade_groups for select to authenticated
  using (public.has_permission('stores', 'view') or public.has_permission('masters', 'view'));
drop policy if exists csg_insert on public.colour_shade_groups;
create policy csg_insert on public.colour_shade_groups for insert to authenticated
  with check (public.has_permission('stores', 'edit') or public.has_permission('masters', 'edit'));
drop policy if exists csg_update on public.colour_shade_groups;
create policy csg_update on public.colour_shade_groups for update to authenticated
  using (public.has_permission('stores', 'edit') or public.has_permission('masters', 'edit'))
  with check (public.has_permission('stores', 'edit') or public.has_permission('masters', 'edit'));
drop policy if exists csg_delete on public.colour_shade_groups;
create policy csg_delete on public.colour_shade_groups for delete to authenticated
  using (public.has_permission('stores', 'edit') or public.has_permission('masters', 'edit'));
grant select, insert, update, delete on public.colour_shade_groups to authenticated;

-- The dyeing line's colour. Nullable: every other process type, and every line raised before this.
alter table public.process_order_lines
  add column if not exists color_id uuid references public.config_lookups(id);
comment on column public.process_order_lines.color_id is
  'Dyeing: the colour this line is dyed to (0860) — its shade group finds the dyer''s Colour-wise rate.';

-- A dyer's shade-group rates in force on a day — the twin of 0859's knitting_confirmed_rates.
-- One row per (shade group, RE-or-general); a "this order" row names its RE and wins there.
create or replace function public.dyeing_confirmed_rates(p_vendor_id uuid, p_on date default current_date)
returns table(shade_group text, sales_order_id uuid, basic_rate numeric, gst_rate_pct numeric, code text, confirmed_on date)
language sql
stable
security invoker
set search_path = ''
as $function$
  select distinct on (l.shade_group, c.sales_order_id)
         l.shade_group, c.sales_order_id, l.basic_rate, l.gst_rate_pct, c.code, c.confirmed_on
    from public.process_rate_confirmations c
    join public.process_rate_confirmation_lines l on l.confirmation_id = c.id
   where c.vendor_id = p_vendor_id
     and c.pricing_mode = 'shade'
     and l.shade_group is not null
     and c.confirmed_on <= p_on
     and (c.validity = 'until_further_notice'
          or c.validity = 'this_order'
          or (c.validity = 'until_date' and c.valid_until >= p_on))
   order by l.shade_group, c.sales_order_id, c.confirmed_on desc, c.created_at desc
$function$;
revoke all on function public.dyeing_confirmed_rates(uuid, date) from public, anon;
grant execute on function public.dyeing_confirmed_rates(uuid, date) to authenticated;
comment on function public.dyeing_confirmed_rates(uuid, date) is
  'Rate Confirmation (0860): a dyer''s shade-group rates in force on a day — latest confirmed and still valid; a this-order row carries its RE.';
