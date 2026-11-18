-- ════════════════════════════════════════════════════════════════════════════
-- Raagam ERP — 0849 Permission comp-off: extra HOURS worked become hours off
--
-- User 2026-11-16: "for comp off there is one flow to claim a comp off and
-- take any other day leave to use it — same I want for permission: if today
-- they work 1 hr more, tomorrow or any other day they come late for 1 hr, it
-- does not come under actual permission but perm comp off." Decisions the
-- same day: claimed + approved (HOD → HR Manager → ED, like a comp-off claim),
-- used by picking it on a Permission request, and it lapses like a comp-off
-- day (a month after the day worked).
--
-- 1. AN HOUR CREDIT IS A COMP-OFF CREDIT WITH `credit_minutes`. Same table,
--    same claim run (`timeoff_comp_off` workflow), same decision, same
--    withdraw, same HOD visibility — nothing in the approval engine changes.
--    Its `credit_days` is 0, so every reader that sums days (the comp-off
--    balance, timeoff_comp_off_available) is unchanged by construction.
-- 2. timeoff_claim_comp_off_hours — the claim, one credit per date.
-- 3. A leave type PERMISSION COMP-OFF (PCO): short time off with no monthly
--    limit, so timeoff_apply treats it as a permission (hours, one day, inside
--    working hours, in advance, overlap, approval) without being edited. A
--    trigger refuses it when the approved, unused hours do not cover it.
-- 4. Approval spends the hours, earliest expiry first, and records each draw
--    in timeoff_comp_off_hour_uses; cancel / revoke gives them back.
-- 5. The day-booking loop in timeoff_request_apply_decision is told to skip
--    hour credits (patched in place, refused loudly if its anchor moved) —
--    otherwise a 0-day hour credit could be marked consumed by a CO booking.
--
-- Nothing is deleted. No existing row changes.
-- ════════════════════════════════════════════════════════════════════════════

-- ─── 1. Hours on a credit ───────────────────────────────────────────────────

alter table public.timeoff_comp_off_credits
  add column if not exists credit_minutes int,
  add column if not exists used_minutes   int not null default 0,
  -- When the extra time was worked (user 2026-11-16: "they can pick 1 hr but
  -- also they need to pick from 7 to 8 pm"). credit_minutes = to − from.
  add column if not exists extra_from     time,
  add column if not exists extra_to       time;

do $$
declare
  v_con text;
begin
  -- The inline check (credit_days in (0.5, 1)) has a generated name; find it by its text.
  for v_con in
    select conname from pg_constraint
     where conrelid = 'public.timeoff_comp_off_credits'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%credit_days%' and conname <> 'timeoff_co_credit_shape'
  loop
    execute format('alter table public.timeoff_comp_off_credits drop constraint %I', v_con);
  end loop;
end $$;

alter table public.timeoff_comp_off_credits drop constraint if exists timeoff_co_credit_shape;
alter table public.timeoff_comp_off_credits add constraint timeoff_co_credit_shape check (
  (credit_minutes is null and credit_days in (0.5, 1) and used_minutes = 0)
  or (credit_minutes between 15 and 720 and credit_days = 0 and used_minutes between 0 and credit_minutes));

-- One live DAY credit and one live HOUR credit per person per worked day.
drop index if exists public.uq_timeoff_co_day;
create unique index if not exists uq_timeoff_co_day
  on public.timeoff_comp_off_credits (coalesce(staff_id, worker_id), worked_date, (credit_minutes is null))
  where status in ('pending', 'approved', 'consumed');

-- ─── 2. Claim hours ─────────────────────────────────────────────────────────

-- An earlier draft of this file took minutes instead of From / To.
drop function if exists public.timeoff_claim_comp_off_hours(uuid, uuid, date[], int, text);

create or replace function public.timeoff_claim_comp_off_hours(
  p_staff_id uuid, p_worker_id uuid, p_dates date[], p_from time, p_to time, p_reason text)
returns int language plpgsql security definer set search_path = '' as $$
declare
  p         record;
  d         date;
  v_id      uuid;
  v_n       int := 0;
  v_today   date := public.timeoff_today();
  p_minutes int;
begin
  if p_from is null or p_to is null or p_to <= p_from then
    raise exception 'Enter when the extra time was worked — To must be after From' using errcode = '23514';
  end if;
  p_minutes := (extract(epoch from (p_to - p_from)) / 60)::int;
  if num_nonnulls(p_staff_id, p_worker_id) <> 1 then
    raise exception 'Pick one staff member or worker' using errcode = '23514';
  end if;
  select * into p from public.timeoff_person(p_staff_id, p_worker_id);
  if p.name is null then raise exception 'Person not found' using errcode = '23503'; end if;
  if not public.timeoff_may_act_for(p_staff_id, p_worker_id, p.location_id, 'create') then
    raise exception 'You can claim only for yourself, or for people in the unit you are working in' using errcode = '42501';
  end if;
  if coalesce(array_length(p_dates, 1), 0) = 0 then
    raise exception 'Pick at least one worked date' using errcode = '23514';
  end if;
  if array_length(p_dates, 1) > 31 then
    raise exception 'At most 31 dates in one claim' using errcode = '23514';
  end if;
  if p_minutes < 15 or p_minutes > 720 then
    raise exception 'Extra time is at least 15 minutes and at most 12 hours' using errcode = '23514';
  end if;
  if btrim(coalesce(p_reason, '')) = '' then
    raise exception 'Say what the work was — the reason is mandatory' using errcode = '23514';
  end if;

  foreach d in array p_dates loop
    if d > v_today then
      raise exception '% is in the future — extra hours are claimed for a day already worked', to_char(d, 'DD/MM/YYYY')
        using errcode = '23514';
    end if;
    if (d + interval '1 month')::date < v_today then
      raise exception 'Hours worked on % would already have expired (a month after the day worked)', to_char(d, 'DD/MM/YYYY')
        using errcode = '23514';
    end if;
    if exists (select 1 from public.timeoff_comp_off_credits c
                where coalesce(c.staff_id, c.worker_id) = coalesce(p_staff_id, p_worker_id)
                  and c.worked_date = d and c.credit_minutes is not null
                  and c.status in ('pending', 'approved', 'consumed')) then
      raise exception 'Extra hours are already claimed for %', to_char(d, 'DD/MM/YYYY') using errcode = '23505';
    end if;
    insert into public.timeoff_comp_off_credits
      (staff_id, worker_id, location_id, worked_date, credit_days, credit_minutes, extra_from, extra_to, reason,
       had_punch, expires_on)
    values
      (p_staff_id, p_worker_id, p.location_id, d, 0, p_minutes, p_from, p_to, upper(btrim(p_reason)),
       p.biometric_id is not null and exists (
         select 1 from public.punches x
          where x.user_id = p.biometric_id
            and (x.punch_time at time zone 'Asia/Kolkata')::date = d),
       (d + interval '1 month')::date)
    returning id into v_id;

    perform public.approval_start_run(
      'timeoff_comp_off', 'timeoff_comp_off_credits', v_id,
      jsonb_build_object('staff_id', p_staff_id, 'worker_id', p_worker_id, 'person_name', p.name,
                         'worked_date', to_char(d, 'DD/MM/YYYY'), 'credit_minutes', p_minutes,
                         'extra_from', to_char(p_from, 'HH12:MI AM'), 'extra_to', to_char(p_to, 'HH12:MI AM')),
      jsonb_build_object('location_id', p.location_id), null, auth.uid());
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- ─── Hours a person can still spend on a permission on p_date ───────────────
-- Approved, worked before the day, not expired by it, less what is already
-- spent, less what pending PCO permissions are holding.
create or replace function public.timeoff_comp_off_minutes_available(
  p_staff uuid, p_worker uuid, p_date date, p_exclude uuid default null)
returns int language sql stable security definer set search_path = '' as $$
  select (coalesce((select sum(c.credit_minutes - c.used_minutes) from public.timeoff_comp_off_credits c
                     where coalesce(c.staff_id, c.worker_id) = coalesce(p_staff, p_worker)
                       and c.credit_minutes is not null and c.status = 'approved'
                       and c.worked_date < p_date and c.expires_on >= p_date), 0)
        - coalesce((select sum(r.duration_minutes) from public.timeoff_requests r
                      join public.timeoff_leave_types t on t.id = r.leave_type_id and t.code = 'PCO'
                     where coalesce(r.staff_id, r.worker_id) = coalesce(p_staff, p_worker)
                       and r.status = 'pending' and r.id is distinct from p_exclude), 0))::int;
$$;

-- ─── 3. The PERMISSION COMP-OFF type ────────────────────────────────────────

insert into public.timeoff_leave_types
  (code, name, color, sort_order, is_active, request_category, applies_to, applicable_gender, is_paid,
   allow_half_day, skip_weekends, skip_holidays, track_balance, default_entitled_days, accrual_type,
   min_advance_notice_days, limit_period, allow_carry_forward, is_encashable,
   sto_limit_mode, sto_limit_period, sto_max_requests, sto_total_minutes, sto_min_minutes, sto_max_minutes)
select 'PCO', 'PERMISSION COMP-OFF', '#14b8a6', p.sort_order + 1, true, 'short_time_off', p.applies_to, 'any', true,
       false, p.skip_weekends, p.skip_holidays, false, 0, 'annual',
       0, 'none', false, false,
       'none', p.sto_limit_period, null, null, p.sto_min_minutes, null
  from public.timeoff_leave_types p
 where p.code = 'PER'
   and not exists (select 1 from public.timeoff_leave_types x where x.code = 'PCO');

-- A PCO permission must be covered by approved, unspent hours.
create or replace function public.timeoff_pco_refuse_uncovered()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_avail int;
begin
  if not exists (select 1 from public.timeoff_leave_types t where t.id = new.leave_type_id and t.code = 'PCO') then
    return new;
  end if;
  v_avail := public.timeoff_comp_off_minutes_available(new.staff_id, new.worker_id, new.start_date, new.id);
  if coalesce(new.duration_minutes, 0) > v_avail then
    raise exception 'Not enough comp-off hours — % min usable on %, % min asked. Claim the extra hours on Compensatory Off first',
      greatest(v_avail, 0), to_char(new.start_date, 'DD/MM/YYYY'), new.duration_minutes using errcode = '23514';
  end if;
  return new;
end $$;

drop trigger if exists trg_timeoff_pco_covered on public.timeoff_requests;
create trigger trg_timeoff_pco_covered
  before insert on public.timeoff_requests
  for each row execute function public.timeoff_pco_refuse_uncovered();

-- ─── 4. Spending and giving back ────────────────────────────────────────────

create table if not exists public.timeoff_comp_off_hour_uses (
  id         uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.timeoff_requests(id) on delete cascade,
  credit_id  uuid not null references public.timeoff_comp_off_credits(id) on delete cascade,
  minutes    int  not null check (minutes > 0),
  created_at timestamptz not null default now()
);
create index if not exists idx_timeoff_co_hour_uses_request on public.timeoff_comp_off_hour_uses (request_id);
create index if not exists idx_timeoff_co_hour_uses_credit  on public.timeoff_comp_off_hour_uses (credit_id);

alter table public.timeoff_comp_off_hour_uses enable row level security;
drop policy if exists timeoff_co_hour_uses_read on public.timeoff_comp_off_hour_uses;
create policy timeoff_co_hour_uses_read on public.timeoff_comp_off_hour_uses for select to authenticated
  using (exists (select 1 from public.timeoff_requests r where r.id = request_id));
-- Written only by the trigger below (security definer); no write policy.
comment on table public.timeoff_comp_off_hour_uses is
  'location-scope: exempt -- which hour credits a PERMISSION COMP-OFF spent (0849); readable exactly when its request is (timeoff_requests RLS), written only by timeoff_pco_settle().';

create or replace function public.timeoff_pco_settle()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_need int;
  v_take int;
  c      record;
  u      record;
begin
  if not exists (select 1 from public.timeoff_leave_types t where t.id = new.leave_type_id and t.code = 'PCO') then
    return new;
  end if;

  if new.status = 'approved' and old.status is distinct from 'approved' then
    v_need := coalesce(new.duration_minutes, 0);
    for c in
      select id, credit_minutes, used_minutes from public.timeoff_comp_off_credits
       where coalesce(staff_id, worker_id) = coalesce(new.staff_id, new.worker_id)
         and credit_minutes is not null and status = 'approved'
         and worked_date < new.start_date and expires_on >= new.start_date
       order by expires_on, worked_date
       for update
    loop
      exit when v_need <= 0;
      v_take := least(v_need, c.credit_minutes - c.used_minutes);
      continue when v_take <= 0;
      insert into public.timeoff_comp_off_hour_uses (request_id, credit_id, minutes) values (new.id, c.id, v_take);
      update public.timeoff_comp_off_credits
         set used_minutes = used_minutes + v_take,
             status       = case when used_minutes + v_take >= credit_minutes then 'consumed' else status end,
             consumed_by  = case when used_minutes + v_take >= credit_minutes then new.id else consumed_by end
       where id = c.id;
      v_need := v_need - v_take;
    end loop;
    if v_need > 0 then
      raise exception 'Not enough comp-off hours left to approve this permission (% min short)', v_need
        using errcode = '23514';
    end if;

  elsif old.status = 'approved' and new.status <> 'approved' then
    for u in select credit_id, minutes from public.timeoff_comp_off_hour_uses where request_id = new.id loop
      update public.timeoff_comp_off_credits
         set used_minutes = greatest(used_minutes - u.minutes, 0),
             status       = case when status = 'consumed' then 'approved' else status end,
             consumed_by  = null
       where id = u.credit_id;
    end loop;
    delete from public.timeoff_comp_off_hour_uses where request_id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists trg_timeoff_pco_settle on public.timeoff_requests;
create trigger trg_timeoff_pco_settle
  after update of status on public.timeoff_requests
  for each row execute function public.timeoff_pco_settle();

-- ─── 5. The day-booking loop skips hour credits ─────────────────────────────

do $$
declare
  v_def text := pg_get_functiondef('public.timeoff_request_apply_decision(uuid, text, uuid, text, timestamptz)'::regprocedure);
  v_old text := 'and status = ''approved'' and worked_date < r.start_date and expires_on >= r.end_date';
  v_new text := 'and status = ''approved'' and credit_minutes is null and worked_date < r.start_date and expires_on >= r.end_date';
begin
  if position('credit_minutes is null' in v_def) > 0 then
    return;  -- already patched
  end if;
  if position(v_old in v_def) = 0 then
    raise exception '0849: the comp-off booking loop in timeoff_request_apply_decision was not found — add "credit_minutes is null" by hand.';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- ─── Grants ─────────────────────────────────────────────────────────────────

revoke all on function public.timeoff_claim_comp_off_hours(uuid, uuid, date[], time, time, text) from public, anon;
revoke all on function public.timeoff_comp_off_minutes_available(uuid, uuid, date, uuid)        from public, anon;
revoke all on function public.timeoff_pco_refuse_uncovered()                                     from public, anon, authenticated;
revoke all on function public.timeoff_pco_settle()                                               from public, anon, authenticated;
grant execute on function public.timeoff_claim_comp_off_hours(uuid, uuid, date[], time, time, text) to authenticated;
grant execute on function public.timeoff_comp_off_minutes_available(uuid, uuid, date, uuid)     to authenticated;
