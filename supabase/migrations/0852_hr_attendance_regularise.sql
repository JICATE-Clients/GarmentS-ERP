-- ============================================================================
-- Raagam ERP — 0852 Attendance REGULARISE (user 2026-11-17)
--
-- "If someone punched in late or out early without asking for anything, they
--  punched, so they are definitely not absent — instead of putting them
--  absent, show it as PENDING." Attendance Correction now works out a PENDING
-- day (late by any minute past the grace, out any minute before Punch Out, or
-- a punch missing, with nothing applied). The person clears it with a
-- Permission / On Duty / Leave, or with the new REGULARISE request — a reason
-- for that one date, approved HOD → HR like every Time Off request. A day
-- still pending when the month closes counts as A (worked out in TS; nothing
-- is stored for it).
--
-- REGULARISE RIDES ON TIME OFF, it does not sit beside it: a leave type
-- (code REG, category 'regularisation'), so `timeoff_apply`, the approval
-- engine (HOD → HR → ED ladder, 0817 / 0820), the HOD-sees-own-department
-- RLS (0817 timeoff_requests_read_hod), the approvals queue and its alerts
-- all carry it without a line changed. 0849's PCO is the same shape.
--
-- Three things Time Off refused that a regularise needs:
--   1. the category — both inline checks list three categories (0770);
--   2. a past date — 0798 refuses a From date before today, for everything.
--      A regularise is ONLY ever about a past (or today's) date, so it is the
--      one exemption, and it is refused for a FUTURE date instead;
--   3. one date, whole day — a regularise explains one day's punches.
--
-- Plus the new alert `attendance.pending` (lib/notifications/events.ts):
-- the employee is told about a pending day each morning (/api/cron/
-- attendance-pending).
--
-- Only ADDS / WIDENS. No row is changed.
-- ============================================================================

-- ─── 1. the category ────────────────────────────────────────────────────────
do $$
declare
  v_con text;
  v_tab text;
begin
  foreach v_tab in array array['timeoff_leave_types', 'timeoff_requests'] loop
    for v_con in
      select conname from pg_constraint
       where conrelid = format('public.%I', v_tab)::regclass and contype = 'c'
         and pg_get_constraintdef(oid) like '%request_category%'
         and pg_get_constraintdef(oid) like '%compensatory_off%'
    loop
      execute format('alter table public.%I drop constraint %I', v_tab, v_con);
    end loop;
  end loop;
end $$;

alter table public.timeoff_leave_types drop constraint if exists timeoff_lt_request_category;
alter table public.timeoff_leave_types add constraint timeoff_lt_request_category
  check (request_category in ('leave', 'short_time_off', 'compensatory_off', 'regularisation'));

alter table public.timeoff_requests drop constraint if exists timeoff_req_request_category;
alter table public.timeoff_requests add constraint timeoff_req_request_category
  check (request_category in ('leave', 'short_time_off', 'compensatory_off', 'regularisation'));

-- ─── 3. one date, whole day ─────────────────────────────────────────────────
alter table public.timeoff_requests drop constraint if exists timeoff_req_regularise_one_day;
alter table public.timeoff_requests add constraint timeoff_req_regularise_one_day
  check (request_category <> 'regularisation' or (start_date = end_date and day_part = 'full'));

-- ─── 2. a past date — the one exemption ─────────────────────────────────────
create or replace function public.timeoff_refuse_past_start()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.start_date is not distinct from old.start_date then
    return new;
  end if;
  -- A REGULARISE explains a day already worked (0852): past or today, never ahead.
  if new.request_category = 'regularisation' then
    if new.start_date > public.timeoff_today() then
      raise exception 'A regularise is for a day already worked — the date cannot be after today (%)',
        to_char(public.timeoff_today(), 'DD/MM/YYYY') using errcode = '23514';
    end if;
    return new;
  end if;
  if new.start_date < public.timeoff_today() then
    raise exception 'Time off is applied in advance — the From date cannot be before today (%)',
      to_char(public.timeoff_today(), 'DD/MM/YYYY') using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.timeoff_refuse_past_start() from public, anon;

-- ─── the REGULARISE type ────────────────────────────────────────────────────
-- No balance, no notice, no half day; Sundays and holidays are not skipped
-- (a regularise names one day, and counting it must give 1). Cloned from PER
-- for who it applies to and where it sorts.
insert into public.timeoff_leave_types
  (code, name, color, sort_order, is_active, request_category, applies_to, applicable_gender, is_paid,
   allow_half_day, skip_weekends, skip_holidays, track_balance, default_entitled_days, accrual_type,
   min_advance_notice_days, limit_period, allow_carry_forward, is_encashable,
   sto_limit_mode, sto_limit_period, sto_max_requests, sto_total_minutes, sto_min_minutes, sto_max_minutes)
select 'REG', 'REGULARISE', '#f59e0b', p.sort_order + 2, true, 'regularisation', p.applies_to, 'any', true,
       false, false, false, false, 0, 'annual',
       0, 'none', false, false,
       'none', p.sto_limit_period, null, null, null, null
  from public.timeoff_leave_types p
 where p.code = 'PER'
   and not exists (select 1 from public.timeoff_leave_types x where x.code = 'REG');

-- ─── the alert ──────────────────────────────────────────────────────────────
insert into public.notification_event_settings (event_key, mandatory, push, fallback_to_admins) values
  ('attendance.pending', false, true, false)
on conflict (event_key) do nothing;

-- ─── checked from the catalog, not assumed ──────────────────────────────────
do $assert$
begin
  if not exists (select 1 from public.timeoff_leave_types where code = 'REG' and request_category = 'regularisation') then
    raise exception '0852: the REGULARISE type was not created (is there a PER type to clone?)';
  end if;
  if not exists (select 1 from public.notification_event_settings where event_key = 'attendance.pending') then
    raise exception '0852: the attendance.pending alert is not seeded';
  end if;
  if (select count(*) from pg_constraint
       where conrelid = 'public.timeoff_requests'::regclass and contype = 'c'
         and pg_get_constraintdef(oid) like '%request_category%'
         and pg_get_constraintdef(oid) like '%compensatory_off%') <> 1 then
    raise exception '0852: timeoff_requests should carry exactly one category check';
  end if;
end $assert$;
