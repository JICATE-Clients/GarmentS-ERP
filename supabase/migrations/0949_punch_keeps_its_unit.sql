-- 0949 — A PUNCH KEEPS THE UNIT IT WAS TAKEN IN (user 2026-12-02).
--
-- The one live reader (BRM9213760531) has stood at Raagam HO since October and is
-- now moving to Unit 3, with a new device taking its place at HO. Until now a
-- punch had no unit of its own: `punches_read` asked `lv_biometric_devices
-- (device_sn)`, i.e. the device's unit AT READ TIME. So the moment the device
-- was set to Unit 3, every HO punch it had ever taken (8,089 on the day) would
-- have moved to Unit 3 with it — gone from an HO-only HR login's attendance,
-- and shown to Unit 3 as if those people worked there.
--
-- Now:
--   1. `punches.location_id` — copied from the device when the punch arrives
--      (a BEFORE INSERT trigger, so the device route needs no change).
--   2. Existing punches are stamped Raagam HO (the user confirmed every punch
--      so far was taken at HO).
--   3. A punch taken while its device had NO unit yet stays NULL, and is given
--      the device's FIRST unit when HR assigns one — the same "unassigned is
--      visible to everyone, so somebody can assign it" rule devices follow.
--      A punch that already has a unit is never moved again.
--   4. `punches_read` reads the punch's own unit, not the device's.
--
-- Nothing is deleted; no punch's time, person or device changes.

begin;

-- 1. The column ------------------------------------------------------------
alter table public.punches
  add column if not exists location_id uuid references public.locations(id);

create index if not exists punches_location_idx on public.punches (location_id);

comment on column public.punches.location_id is
  'The unit this punch was taken in — the device''s unit at the moment the '
  'punch arrived (0949). Never follows a device that is moved later.';

-- 2. Every punch so far was taken at Raagam HO -----------------------------
update public.punches
   set location_id = (select id from public.locations where code = 'HO')
 where location_id is null;

-- 3a. New punches copy their device's unit ---------------------------------
create or replace function public.punch_stamp_location()
returns trigger
language plpgsql
security definer
set search_path to ''
as $f$
begin
  if new.location_id is null then
    select d.location_id into new.location_id
      from public.biometric_devices d
     where d.serial_no = new.device_sn;
  end if;
  return new;
end
$f$;

revoke all on function public.punch_stamp_location() from public, anon;

drop trigger if exists punches_stamp_location on public.punches;
create trigger punches_stamp_location
  before insert on public.punches
  for each row execute function public.punch_stamp_location();

-- 3b. A device's first unit is given to its not-yet-placed punches --------
create or replace function public.device_place_unplaced_punches()
returns trigger
language plpgsql
security definer
set search_path to ''
as $f$
begin
  if new.location_id is not null then
    update public.punches
       set location_id = new.location_id
     where device_sn = new.serial_no
       and location_id is null;
  end if;
  return new;
end
$f$;

revoke all on function public.device_place_unplaced_punches() from public, anon;

drop trigger if exists biometric_devices_place_punches on public.biometric_devices;
create trigger biometric_devices_place_punches
  after update of location_id on public.biometric_devices
  for each row
  when (new.location_id is distinct from old.location_id)
  execute function public.device_place_unplaced_punches();

-- 4. Who may read a punch: by the punch's own unit -------------------------
-- Constant call wrapped as (select …) per 0890.
drop policy if exists punches_read on public.punches;
create policy punches_read on public.punches
  for select to authenticated
  using (
    (select public.has_permission('hr_payroll', 'view'))
    and (location_id is null or public.has_location_access(location_id))
  );

commit;

-- VERIFY (read-only; run after):
--   select location_id is null as unplaced, count(*) from public.punches group by 1;
--     → one row, unplaced = false, count = every punch
--   select l.code, count(*) from public.punches p join public.locations l on l.id = p.location_id group by 1;
--     → HO = every punch
