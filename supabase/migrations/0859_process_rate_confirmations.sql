-- 0859 · PROCESS ▸ RATE CONFIRMATION — the job-work rate card (spec "Rate Confirmation &
-- Over-Budget Approval System" Phase 2, user 2026-11-17; plan doc/process/rate-confirmation-plan.md).
--
-- A vendor's agreed job-work rate, confirmed BEFORE orders are placed. One confirmation = one
-- vendor, one PRICING MODE, one validity, and its rate lines:
--   category  KNITTING — a rate per fabric CATEGORY (Single Jersey, Derby Rib …)      ← built now
--   shade     DYEING   — a rate per SHADE GROUP, whatever the construction          ← Phase 3
--   process   FINISHING / COMPACTING / IRONING — a flat rate per process          ← Phase 4
-- The tables carry all three modes so Phases 3–4 add screens, not a second card.
--
-- LOCKED DECISIONS (spec §2): D1 no MD approval — saved is confirmed; the budget check sits on
-- the ORDER, where qty and margin are known. D2 validity = Price Confirmation's three: this
-- order (one RE) / until a date / until further notice. D5 Net = Basic × (1 + GST %), GST
-- defaulting to 5 %.
--
-- WHICH RATE IS IN FORCE — `knitting_confirmed_rates(vendor)`: for each fabric category, the
-- latest confirmation (by Confirmed On, then entry) that is valid today; a "this order" line
-- applies only to its own RE and wins over a general one there. A later confirmation SUPERSEDES
-- an earlier one — that is how a rate is revised (AGENTS.md "Duplicates": a dated document).
--
-- COMPANY-WIDE, not per unit: a knitter's agreed rate is the same whichever unit raises the KO,
-- so the rate card carries no location (like the masters it is built from). Gated by `stores`,
-- the permission the KO and every Process screen answer to.
--
-- The spec's §7 SQL names `vendors`, `users`, `fabric_categories`, `colour_master`; here they are
-- `master_vendors`, `profiles`, `categories` (FABRIC class) and — Phase 3 — the colour master.

create table if not exists public.process_rate_confirmations (
  id             uuid primary key default gen_random_uuid(),
  code           text unique,
  vendor_id      uuid not null references public.master_vendors(id),
  pricing_mode   text not null check (pricing_mode in ('category', 'shade', 'process')),
  validity       text not null default 'until_further_notice'
                   check (validity in ('this_order', 'until_date', 'until_further_notice')),
  sales_order_id uuid references public.sales_orders(id),
  valid_until    date,
  confirmed_on   date not null default current_date,
  remarks        text,
  created_by     uuid default auth.uid() references public.profiles(id),
  created_at     timestamptz not null default now(),
  constraint prc_this_order_names_re check (validity <> 'this_order' or sales_order_id is not null),
  constraint prc_until_date_has_date check (validity <> 'until_date' or valid_until is not null),
  constraint prc_until_after_confirmed check (valid_until is null or valid_until >= confirmed_on)
);
create index if not exists idx_prc_vendor on public.process_rate_confirmations(vendor_id, pricing_mode);

create table if not exists public.process_rate_confirmation_lines (
  id              uuid primary key default gen_random_uuid(),
  confirmation_id uuid not null references public.process_rate_confirmations(id) on delete cascade,
  sno             integer not null default 0,
  category_id     uuid references public.categories(id),
  shade_group     text check (shade_group in ('white_bleach', 'light_pastels', 'medium_brights', 'dark_extra_dark', 'special_melange')),
  process_id      uuid references public.processes(id),
  basic_rate      numeric(12,2) not null check (basic_rate > 0),
  gst_rate_pct    numeric(5,2) not null default 5 check (gst_rate_pct >= 0 and gst_rate_pct <= 28),
  constraint prcl_one_key check (num_nonnulls(category_id, shade_group, process_id) = 1)
);
create index if not exists idx_prcl_conf on public.process_rate_confirmation_lines(confirmation_id);
-- One rate per key on one confirmation (AGENTS.md "Pick once": the key IS the line).
create unique index if not exists uq_prcl_category on public.process_rate_confirmation_lines(confirmation_id, category_id) where category_id is not null;
create unique index if not exists uq_prcl_shade on public.process_rate_confirmation_lines(confirmation_id, shade_group) where shade_group is not null;
create unique index if not exists uq_prcl_process on public.process_rate_confirmation_lines(confirmation_id, process_id) where process_id is not null;

-- RTC/26-27/0001 — the financial year's own count, as KO/26-27/0001 (next_knitting_order_no).
create or replace function public.process_rate_confirmation_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_y int := case when extract(month from (now() at time zone 'Asia/Kolkata')) >= 4
                  then extract(year from (now() at time zone 'Asia/Kolkata'))::int
                  else extract(year from (now() at time zone 'Asia/Kolkata'))::int - 1 end;
  v_tag text := to_char(v_y % 100, 'FM00') || '-' || to_char((v_y + 1) % 100, 'FM00');
  v_n int;
begin
  if new.code is not null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('process_rate_confirmation_code'));
  select coalesce(max(substring(c.code from '(\d+)$')::int), 0) + 1 into v_n
    from public.process_rate_confirmations c where c.code like 'RTC/' || v_tag || '/%';
  new.code := 'RTC/' || v_tag || '/' || to_char(v_n, 'FM0000');
  return new;
end;
$function$;
revoke all on function public.process_rate_confirmation_code() from public, anon, authenticated;
drop trigger if exists trg_prc_code on public.process_rate_confirmations;
create trigger trg_prc_code before insert on public.process_rate_confirmations
  for each row execute function public.process_rate_confirmation_code();

-- RLS — the Process screens' own permission.
alter table public.process_rate_confirmations enable row level security;
alter table public.process_rate_confirmation_lines enable row level security;

drop policy if exists prc_select on public.process_rate_confirmations;
create policy prc_select on public.process_rate_confirmations for select to authenticated using (public.has_permission('stores', 'view'));
drop policy if exists prc_insert on public.process_rate_confirmations;
create policy prc_insert on public.process_rate_confirmations for insert to authenticated with check (public.has_permission('stores', 'create'));
drop policy if exists prc_update on public.process_rate_confirmations;
create policy prc_update on public.process_rate_confirmations for update to authenticated
  using (public.has_permission('stores', 'edit')) with check (public.has_permission('stores', 'edit'));
drop policy if exists prc_delete on public.process_rate_confirmations;
create policy prc_delete on public.process_rate_confirmations for delete to authenticated using (public.has_permission('stores', 'delete'));

-- Lines: an edit rewrites them (delete + insert), so delete answers to EDIT as well — AGENTS.md
-- "Permission overrides": a line delete policy on `delete` alone doubles every line for an
-- edit-only role.
drop policy if exists prcl_select on public.process_rate_confirmation_lines;
create policy prcl_select on public.process_rate_confirmation_lines for select to authenticated using (public.has_permission('stores', 'view'));
drop policy if exists prcl_insert on public.process_rate_confirmation_lines;
create policy prcl_insert on public.process_rate_confirmation_lines for insert to authenticated
  with check (public.has_permission('stores', 'create') or public.has_permission('stores', 'edit'));
drop policy if exists prcl_update on public.process_rate_confirmation_lines;
create policy prcl_update on public.process_rate_confirmation_lines for update to authenticated
  using (public.has_permission('stores', 'edit')) with check (public.has_permission('stores', 'edit'));
drop policy if exists prcl_delete on public.process_rate_confirmation_lines;
create policy prcl_delete on public.process_rate_confirmation_lines for delete to authenticated
  using (public.has_permission('stores', 'edit') or public.has_permission('stores', 'delete'));

grant select, insert, update, delete on public.process_rate_confirmations, public.process_rate_confirmation_lines to authenticated;

-- The knitter's category rates IN FORCE on a day. One row per (category, RE-or-general): a
-- "this order" line names its RE; the KO prefers that row for that RE, else the general one.
create or replace function public.knitting_confirmed_rates(p_vendor_id uuid, p_on date default current_date)
returns table(category_id uuid, sales_order_id uuid, basic_rate numeric, gst_rate_pct numeric, code text, confirmed_on date)
language sql
stable
security invoker
set search_path = ''
as $function$
  select distinct on (l.category_id, c.sales_order_id)
         l.category_id, c.sales_order_id, l.basic_rate, l.gst_rate_pct, c.code, c.confirmed_on
    from public.process_rate_confirmations c
    join public.process_rate_confirmation_lines l on l.confirmation_id = c.id
   where c.vendor_id = p_vendor_id
     and c.pricing_mode = 'category'
     and l.category_id is not null
     and c.confirmed_on <= p_on
     and (c.validity = 'until_further_notice'
          or c.validity = 'this_order'
          or (c.validity = 'until_date' and c.valid_until >= p_on))
   order by l.category_id, c.sales_order_id, c.confirmed_on desc, c.created_at desc
$function$;
revoke all on function public.knitting_confirmed_rates(uuid, date) from public, anon;
grant execute on function public.knitting_confirmed_rates(uuid, date) to authenticated;
comment on function public.knitting_confirmed_rates(uuid, date) is
  'Rate Confirmation (0859): a knitter''s category rates in force on a day — latest confirmed and still valid; a this-order row carries its RE.';
