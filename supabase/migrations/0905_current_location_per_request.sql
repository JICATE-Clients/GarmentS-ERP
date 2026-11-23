-- 0905 — "WHICH UNIT AM I IN?" IS WORKED OUT ONCE PER REQUEST
-- (2026-11-19, app speed — after 0880, 0890, 0900; user chose "do it, with the
-- edge case checked").
--
-- 0900 took the unit check out of the per-row path in 321 policies. About 900
-- more calls cannot be hoisted that way: lv_*(), has_order_access() and
-- has_amendment_access() look up a PARENT row (per row by nature) and then ask
-- is_current_location() about it — which recomputed the caller's current unit
-- from scratch each time (every unit's access check + the profile, then
-- access again). order_work_flow_milestones: 6 rows, 147 ms.
--
-- 1. current_location() REMEMBERS ITS ANSWER for the rest of the transaction
--    (one PostgREST request), keyed by user, in a transaction-local setting.
--    Nothing outlives the transaction, so nothing crosses requests or users.
-- 2. is_current_location() drops its second has_location_access() call: the
--    unit it compares against comes from current_location(), which only ever
--    returns a unit the caller can access, so that check was always true.
-- 3. THE EDGE CASE IS CLOSED, NOT NARROWED. The answer depends on four tables
--    — profiles (current/default unit, email, super-admin), user_access,
--    user_access_locations, locations. A statement-level trigger on each
--    clears the remembered answer whenever any of them changes, so a request
--    that switches unit and then reads sees the new unit.
--
-- Safe with parallel query: every function on this path is PARALLEL UNSAFE
-- (checked: 356 of 356), so none runs in a parallel worker, where a setting
-- cannot be written.

set local lock_timeout = '5s';

create or replace function public.current_location(uid uuid default auth.uid())
returns uuid
language plpgsql
stable security definer
set search_path to ''
as $function$
declare
  memo text := current_setting('raagam.current_location', true);
  r uuid;
begin
  if uid is not null and memo is not null and memo <> '' and split_part(memo, '|', 1) = uid::text then
    return nullif(split_part(memo, '|', 2), '')::uuid;
  end if;

  -- Unchanged from before: the unit the caller is working in.
  with allowed as (
    select l.id, l.is_default
    from public.locations l
    where l.is_active
      and public.has_location_access(l.id, uid)
  ), me as (
    select p.current_location_id, p.default_location_id
    from public.profiles p
    where p.id = uid
  )
  select coalesce(
    (select a.id from allowed a, me m where a.id = m.current_location_id),
    (select a.id from allowed a, me m where a.id = m.default_location_id),
    (select a.id from allowed a where a.is_default limit 1),
    (select a.id from allowed a where (select count(*) from allowed) = 1)
  ) into r;

  if uid is not null then
    perform set_config('raagam.current_location', uid::text || '|' || coalesce(r::text, ''), true);
  end if;
  return r;
end;
$function$;

create or replace function public.is_current_location(p_location_id uuid, uid uuid default auth.uid())
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  -- current_location() only returns a unit the caller can access, so the
  -- has_location_access() this used to repeat here was always true.
  select p_location_id is not null
     and p_location_id = public.current_location(uid);
$function$;

-- Forget the remembered unit whenever anything it depends on changes.
create or replace function public.forget_current_location()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform set_config('raagam.current_location', '', true);
  return null;
end;
$function$;
revoke all on function public.forget_current_location() from public, anon;

drop trigger if exists forget_current_location on public.profiles;
create trigger forget_current_location after insert or update or delete on public.profiles
  for each statement execute function public.forget_current_location();
drop trigger if exists forget_current_location on public.user_access;
create trigger forget_current_location after insert or update or delete on public.user_access
  for each statement execute function public.forget_current_location();
drop trigger if exists forget_current_location on public.user_access_locations;
create trigger forget_current_location after insert or update or delete on public.user_access_locations
  for each statement execute function public.forget_current_location();
drop trigger if exists forget_current_location on public.locations;
create trigger forget_current_location after insert or update or delete on public.locations
  for each statement execute function public.forget_current_location();
