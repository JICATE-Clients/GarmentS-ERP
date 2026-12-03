-- ============================================================================
-- 5000 — UNIT CAPACITY (GarmentS-only, overnight 2026-12-02; Ask GarmentS Phase B)
--
-- What a production unit can sew in a day, as a dated master: one row per unit
-- per effective date, so a revision is entered as a new row on a later date
-- (the "dated or versioned documents" exemption in AGENTS.md "Duplicates").
-- Read by the Unit Capacity screen (/ai/unit-capacity) and by Ask GarmentS's
-- `unit_capacity` tool, which answers "can Unit 2 take 20,000 pcs by March?".
--
-- available_minutes_per_day is DERIVED, never typed: operators × shift hours ×
-- 60 × shifts × efficiency. A stored generated column, so every reader gets the
-- same number and nobody can save one that disagrees with its inputs.
--
-- Access: Master Data permission AND the unit's allocation (AGENTS.md
-- "Locations: allocated units only") — capacity is a fact about ONE unit.
-- GarmentS-only, numbered from 5000 so a Raagam merge never collides.
-- ============================================================================

create table if not exists public.unit_capacity (
  id                        uuid primary key default gen_random_uuid(),
  location_id               uuid not null references public.locations(id) on delete restrict,
  effective_from            date not null default current_date,
  machines                  integer not null default 0 check (machines >= 0),
  operators                 integer not null default 0 check (operators >= 0),
  shift_hours               numeric(5,2) not null default 8 check (shift_hours > 0 and shift_hours <= 24),
  shifts_per_day            integer not null default 1 check (shifts_per_day between 1 and 3),
  efficiency_pct            numeric(5,2) not null default 60 check (efficiency_pct > 0 and efficiency_pct <= 100),
  available_minutes_per_day numeric(14,2) generated always as
    (operators * shift_hours * 60 * shifts_per_day * efficiency_pct / 100) stored,
  notes                     text,
  is_active                 boolean not null default true,
  created_by                uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  constraint unit_capacity_unit_date_uq unique (location_id, effective_from)
);

create index if not exists idx_unit_capacity_location on public.unit_capacity (location_id, effective_from desc);

drop trigger if exists trg_unit_capacity_updated on public.unit_capacity;
create trigger trg_unit_capacity_updated before update on public.unit_capacity
  for each row execute function public.set_updated_at();

alter table public.unit_capacity enable row level security;

drop policy if exists unit_capacity_read on public.unit_capacity;
create policy unit_capacity_read on public.unit_capacity for select to authenticated
  using ((select public.has_permission('masters', 'view')) and public.has_location_access(location_id));

drop policy if exists unit_capacity_insert on public.unit_capacity;
create policy unit_capacity_insert on public.unit_capacity for insert to authenticated
  with check ((select public.has_permission('masters', 'create')) and public.has_location_access(location_id));

drop policy if exists unit_capacity_update on public.unit_capacity;
create policy unit_capacity_update on public.unit_capacity for update to authenticated
  using ((select public.has_permission('masters', 'edit')) and public.has_location_access(location_id))
  with check ((select public.has_permission('masters', 'edit')) and public.has_location_access(location_id));

drop policy if exists unit_capacity_delete on public.unit_capacity;
create policy unit_capacity_delete on public.unit_capacity for delete to authenticated
  using ((select public.has_permission('masters', 'delete')) and public.has_location_access(location_id));

revoke all on public.unit_capacity from anon;
grant select, insert, update, delete on public.unit_capacity to authenticated;

notify pgrst, 'reload schema';
