-- ════════════════════════════════════════════════════════════════════════════
-- Raagam ERP — 0848 Attendance Correction: HR's correction of one person's day
--
-- User 2026-11-16: Time & Attendance ▸ Attendance Correction — the final
-- attendance of everyone for a month (present, OD, CL, LOP … all counted),
-- separate for staff and workers, and HR may CORRECT a day (a missed punch:
-- Absent → Present, with a reason).
--
-- The month itself is worked out in the app from punches, approved Time Off,
-- holidays and week offs (lib/hr/attendance-correction-service.ts); nothing is
-- stored for it. This table holds only the exceptions HR typed: one row per
-- person per day, and that row's status replaces the calculated one.
--
--   P  present · HD half day · A absent · OD on duty · CL / EL / SL / CO leave
--   LOP loss of pay · WO week off · H holiday
--
-- Unit-scoped like timeoff_requests (0770): location_id defaults to the unit
-- the operator is working in, and every policy asks is_current_location().
-- ════════════════════════════════════════════════════════════════════════════

create table if not exists public.hr_attendance_corrections (
  id          uuid primary key default gen_random_uuid(),
  staff_id    uuid references public.staff(id) on delete cascade,
  worker_id   uuid references public.workers(id) on delete cascade,
  work_date   date not null,
  status      text not null
              check (status in ('P','HD','A','OD','CL','EL','SL','CO','LOP','WO','H')),
  reason      text not null check (btrim(reason) <> ''),
  location_id uuid not null default public.current_location() references public.locations(id),
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint hr_attendance_corrections_one_person check ((staff_id is null) <> (worker_id is null))
);

create unique index if not exists hr_attendance_corrections_staff_day
  on public.hr_attendance_corrections (staff_id, work_date) where staff_id is not null;
create unique index if not exists hr_attendance_corrections_worker_day
  on public.hr_attendance_corrections (worker_id, work_date) where worker_id is not null;
create index if not exists hr_attendance_corrections_date
  on public.hr_attendance_corrections (work_date);

drop trigger if exists trg_hr_attendance_corrections_updated on public.hr_attendance_corrections;
create trigger trg_hr_attendance_corrections_updated before update on public.hr_attendance_corrections
  for each row execute function public.set_updated_at();

alter table public.hr_attendance_corrections enable row level security;

drop policy if exists hr_att_corr_read   on public.hr_attendance_corrections;
drop policy if exists hr_att_corr_insert on public.hr_attendance_corrections;
drop policy if exists hr_att_corr_update on public.hr_attendance_corrections;
drop policy if exists hr_att_corr_delete on public.hr_attendance_corrections;
create policy hr_att_corr_read on public.hr_attendance_corrections for select to authenticated
  using (public.has_permission('hr_payroll', 'view') and public.is_current_location(location_id));
create policy hr_att_corr_insert on public.hr_attendance_corrections for insert to authenticated
  with check (public.has_permission('hr_payroll', 'edit') and public.is_current_location(location_id));
create policy hr_att_corr_update on public.hr_attendance_corrections for update to authenticated
  using (public.has_permission('hr_payroll', 'edit') and public.is_current_location(location_id))
  with check (public.has_permission('hr_payroll', 'edit') and public.is_current_location(location_id));
create policy hr_att_corr_delete on public.hr_attendance_corrections for delete to authenticated
  using (public.has_permission('hr_payroll', 'edit') and public.is_current_location(location_id));

comment on table public.hr_attendance_corrections is
  'HR''s correction of one person''s attendance on one day (0848); replaces the day worked out from punches / Time Off on Attendance Correction.';
