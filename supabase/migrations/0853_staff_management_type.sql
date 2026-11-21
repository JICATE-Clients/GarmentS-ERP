-- 0853 — "Management" as a staff Employment Type (user 2026-11-21).
--
-- The owners and directors need a staff record so they can log in and have a
-- My Profile, but they do not punch and are not paid through payroll: "there
-- should be one field for management staff which is the owner people … just
-- basic details for them". The app gives a Management record a short form
-- (Identity, Engagement, Address; no photo) and leaves it out of Attendance,
-- payroll and the HR headcounts (lib/hr/types.ts `STAFF_EMPLOYMENT_TYPES`).
--
-- STAFF ONLY. `workers.employment_type` keeps its five values (0553): an owner
-- is never a worker.
--
-- The column was born `staff_type` (0534) and renamed (0553), so its check
-- constraint may carry either name. Every check on staff that mentions the
-- column is dropped and ONE named check put back — widening a set, so no
-- existing row can fail it.

do $$
declare c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.staff'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%employment_type%'
  loop
    execute format('alter table public.staff drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.staff
  add constraint staff_employment_type_check
  check (employment_type in ('Permanent', 'Temporary', 'Contract', 'Probation', 'Trainee', 'Management'));

comment on column public.staff.employment_type is
  'Permanent / Temporary / Contract / Probation / Trainee, or Management (owners & directors: basic details only, not in attendance, payroll or headcount — 0853).';
