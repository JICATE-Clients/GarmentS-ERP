-- 0854 — Unit transfers: moving staff and workers between units, with history
-- (user 2026-11-23: "if we want to swap the staffs or workers from one location to
-- another … we need option for that"; chose one-and-many, with a history).
--
-- A person's unit is `staff.location_id` / `workers.location_id`, read-only on the
-- record since 2026-09-16 (a person belongs to the unit they are entered under). A
-- TRANSFER is now the one way it changes: HR ▸ the person's record ▸ Transfer, or
-- ticking several on the Staff / Workers list ▸ Transfer to unit. The server action
-- (lib/hr/transfer-actions.ts) checks the caller may open BOTH units, moves the
-- person, and writes one row here per person moved.
--
-- WHO MAY READ A ROW: anyone with HR view who may open EITHER unit — the unit the
-- person left still needs to see that they left, and the unit they joined that they
-- came. Rows are written only by the server action (service role, after its own
-- checks), so there is no insert / update / delete policy: history is not edited.

create table if not exists public.hr_unit_transfers (
  id               uuid primary key default gen_random_uuid(),
  staff_id         uuid references public.staff(id) on delete cascade,
  worker_id        uuid references public.workers(id) on delete cascade,
  from_location_id uuid not null references public.locations(id),
  to_location_id   uuid not null references public.locations(id),
  effective_date   date not null default current_date,
  reason           text not null check (btrim(reason) <> ''),
  created_by       uuid default auth.uid() references public.profiles(id),
  created_at       timestamptz not null default now(),
  constraint hr_unit_transfers_one_person check ((staff_id is null) <> (worker_id is null)),
  constraint hr_unit_transfers_moves check (from_location_id <> to_location_id)
);

create index if not exists hr_unit_transfers_staff on public.hr_unit_transfers (staff_id) where staff_id is not null;
create index if not exists hr_unit_transfers_worker on public.hr_unit_transfers (worker_id) where worker_id is not null;

alter table public.hr_unit_transfers enable row level security;

drop policy if exists hr_unit_transfers_read on public.hr_unit_transfers;
create policy hr_unit_transfers_read on public.hr_unit_transfers for select to authenticated
  using (
    public.has_permission('hr_payroll', 'view')
    and (public.has_location_access(from_location_id) or public.has_location_access(to_location_id))
  );

comment on table public.hr_unit_transfers is
  'One row per person moved between units (0854). Written only by the HR transfer action; read-only history.';
