-- ============================================================================
-- Raagam ERP — 0936 Advance Requests + Pay Setup masters
--
-- User 2026-11-24: "in Advances it should be advance requests like the time-off
-- requests — people can request their advances — and like Time Off Setup there
-- can be a Pay Setup holding the master data for allowances, deductions and all
-- other pay masters". Decisions taken with the user the same day:
--   • approval  = the SAME ladder as Time Off: Department HOD → HR Manager → ED,
--                 approve closes at any stage, forward sends it up (0817/0820/0821);
--   • repayment = a monthly instalment cut in payroll until the advance is cleared;
--   • masters   = Allowance / Deduction / Advance-Loan types are edited on
--                 HR ▸ Pay ▸ Pay Setup (HR's edit right), no longer only Master Data;
--   • Allowances & Deductions pick their TYPE from those masters (no payroll yet).
--
-- 1. hr_advances grows a request's shape: type (advance_loan_types), number of
--    instalments, the instalment, the first month recovered, unit, decision
--    stamps — and three new states: pending (awaiting approval), rejected,
--    withdrawn. Every existing row keeps its status; nothing is rewritten.
-- 2. hr_advance_request(): the ONE way an employee (or HR for them) asks. It
--    inserts the row and starts the approval run in one transaction, like
--    timeoff_apply. hr_advance_withdraw() cancels a pending one.
-- 3. hr_advance_apply_decision(): approved → open (recovery starts), rejected,
--    cancelled → withdrawn. Wired into approval_apply_terminal with the same
--    anchor-replace 0770 used, refused loudly if the anchor is missing.
-- 4. The default flow for 'hr_advance_request' is the Time Off ladder, and the
--    HR approve-closes / forward / next-stage functions learn the new key.
-- 5. Payroll: payroll_lines.advance_deduction + hr_advance_recoveries (one row
--    per advance per run line). _hr_payroll_apply_advances() cuts each open
--    advance's instalment (never more than its balance, never past a zero net);
--    recalculation re-creates the lines, so their recoveries go with them.
--    Approving the run settles them into hr_advances.repaid_amount
--    (hr_payroll_settle_advances), closing an advance once it is repaid.
--    _hr_payroll_apply_fines (0629) now also takes the advance off the net, so a
--    late fine approval cannot quietly undo an instalment.
-- 6. GL 1150 Staff Advances (asset) for the payroll journal's recovery credit.
-- 7. hr_adjustments.allowance_id / deduction_id: the type picked from a master.
-- 8. RLS: an employee reads their OWN advances, an HOD their department's;
--    HR's edit right may write the three pay masters (Masters' right still can).
--
-- Nothing is deleted. Existing advances, adjustments and masters are untouched.
-- ============================================================================

-- ─── 1. hr_advances: the request's shape ────────────────────────────────────

alter table public.hr_advances
  add column if not exists loan_type_id       uuid references public.advance_loan_types(id),
  add column if not exists instalments        integer not null default 1,
  add column if not exists instalment_amount  numeric(14,2),
  add column if not exists recover_from       date,
  add column if not exists location_id        uuid references public.locations(id),
  add column if not exists requested_by       uuid references public.profiles(id),
  add column if not exists decided_by         uuid references public.profiles(id),
  add column if not exists decided_at         timestamptz,
  add column if not exists decision_remark    text;

alter table public.hr_advances drop constraint if exists hr_advances_instalments_check;
alter table public.hr_advances add constraint hr_advances_instalments_check
  check (instalments between 1 and 60);

alter table public.hr_advances drop constraint if exists hr_advances_status_check;
alter table public.hr_advances add constraint hr_advances_status_check
  check (status in ('pending', 'rejected', 'withdrawn', 'open', 'repaying', 'closed', 'cancelled'));

comment on column public.hr_advances.recover_from is
  '0936 — the first month payroll cuts an instalment (the 1st of that month).';

-- ─── 2. Request / withdraw ──────────────────────────────────────────────────

create or replace function public.hr_advance_request(
  p_staff uuid, p_worker uuid, p_loan_type uuid, p_amount numeric, p_instalments integer,
  p_recover_from date, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  p      record;
  t      public.advance_loan_types;
  v_id   uuid;
  v_n    integer := coalesce(p_instalments, 1);
  v_from date := date_trunc('month', coalesce(p_recover_from, (now() + interval '1 month')::date))::date;
begin
  if num_nonnulls(p_staff, p_worker) <> 1 then raise exception 'Pick one person' using errcode = '22023'; end if;
  select * into p from public.timeoff_person(p_staff, p_worker);
  if p.name is null then raise exception 'That person was not found' using errcode = '23503'; end if;
  if not coalesce(p.is_active, true) then
    raise exception '% is not active', p.name using errcode = '55000';
  end if;
  if not public.timeoff_may_act_for(p_staff, p_worker, p.location_id, 'create') then
    raise exception 'You can request an advance only for yourself, or for people in the unit you are working in'
      using errcode = '42501';
  end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount' using errcode = '23514'; end if;
  if v_n < 1 or v_n > 60 then
    raise exception 'Repay over 1 to 60 months' using errcode = '23514';
  end if;
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Say what the advance is for' using errcode = '23514'; end if;
  if v_from < date_trunc('month', now())::date then
    raise exception 'Recovery cannot start in a month that has already passed' using errcode = '23514';
  end if;
  if p_loan_type is not null then
    select * into t from public.advance_loan_types where id = p_loan_type;
    if t.id is null then raise exception 'Unknown advance type' using errcode = '23503'; end if;
    if coalesce(t.inactive, false) then raise exception '% is switched off', t.short_name using errcode = '55000'; end if;
  end if;
  -- One open request at a time: a second ask while the first waits is a duplicate.
  if exists (select 1 from public.hr_advances a
              where a.employee_id = coalesce(p_staff, p_worker) and a.status = 'pending') then
    raise exception '% already has an advance request waiting for approval', p.name using errcode = '23505';
  end if;

  insert into public.hr_advances
    (employee_type, employee_id, employee_name, amount, reason, advance_date, status,
     loan_type_id, instalments, instalment_amount, recover_from, location_id, requested_by)
  values
    (case when p_staff is not null then 'staff' else 'worker' end, coalesce(p_staff, p_worker), p.name,
     round(p_amount, 2), upper(btrim(p_reason)), current_date, 'pending',
     p_loan_type, v_n, round(p_amount / v_n, 2), v_from, p.location_id, auth.uid())
  returning id into v_id;

  perform public.approval_start_run(
    'hr_advance_request',
    'hr_advances',
    v_id,
    jsonb_build_object(
      'staff_id', p_staff, 'worker_id', p_worker,
      'person_name', p.name,
      'person_kind', case when p_staff is null then 'worker' else 'staff' end,
      'advance_type', t.short_name,
      'amount', round(p_amount, 2),
      'instalments', v_n,
      'recover_from', v_from),
    jsonb_build_object('location_id', p.location_id, 'staff_id', p_staff, 'worker_id', p_worker, 'person_name', p.name),
    null,
    auth.uid());
  return v_id;
end $$;

create or replace function public.hr_advance_withdraw(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a     public.hr_advances;
  v_run public.approval_runs;
begin
  if btrim(coalesce(p_reason, '')) = '' then raise exception 'Say why it is being withdrawn' using errcode = '23514'; end if;
  select * into a from public.hr_advances where id = p_id;
  if a.id is null then raise exception 'Not found' using errcode = '23503'; end if;
  if not public.timeoff_may_act_for(
           case when a.employee_type = 'staff' then a.employee_id end,
           case when a.employee_type = 'worker' then a.employee_id end,
           a.location_id, 'edit') then
    raise exception 'You can withdraw only your own requests, or those in the unit you are working in'
      using errcode = '42501';
  end if;
  if a.status <> 'pending' then
    raise exception 'Only a pending request can be withdrawn (this one is %)', a.status using errcode = '55000';
  end if;
  select * into v_run from public.approval_runs
   where subject_table = 'hr_advances' and subject_id = p_id and status = 'in_progress'
   order by started_at desc limit 1
   for update;
  if v_run.id is null then raise exception 'This has no open approval to withdraw — reload' using errcode = '55000'; end if;
  insert into public.approval_run_events (run_id, step_order, action, actor_id, comment)
  values (v_run.id, v_run.current_step, 'cancel', auth.uid(), upper(btrim(p_reason)));
  update public.approval_runs
     set status = 'cancelled', completed_at = now(), lock_version = lock_version + 1
   where id = v_run.id;
end $$;

-- ─── 3. The decision ────────────────────────────────────────────────────────

create or replace function public.hr_advance_apply_decision(
  p_id uuid, p_run_status text, p_actor uuid, p_remark text, p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.hr_advances;
begin
  select * into a from public.hr_advances where id = p_id for update;
  if a.id is null or a.status <> 'pending' then
    raise exception 'Advance request % is not awaiting a decision — reload, it may already have been decided', p_id
      using errcode = '55000';
  end if;
  update public.hr_advances
     set status = case p_run_status when 'completed' then 'open'
                                    when 'rejected'  then 'rejected'
                                    else 'withdrawn' end,
         decided_by = p_actor, decided_at = p_at, decision_remark = p_remark
   where id = a.id;
end $$;

do $$
declare
  v_def    text := pg_get_functiondef('public.approval_apply_terminal()'::regprocedure);
  v_anchor text := E'    raise exception\n        ''approval_apply_terminal: no terminal callback';
  v_branch text := E'    if new.subject_table = ''hr_advances'' then\n'
                || E'        perform public.hr_advance_apply_decision(new.subject_id, new.status, new.final_actor_id, v_remark, coalesce(new.completed_at, now()));\n'
                || E'        return new;\n'
                || E'    end if;\n\n';
begin
  if position('''hr_advances''' in v_def) > 0 then
    return;  -- already there (a re-run)
  end if;
  if position(v_anchor in v_def) = 0 then
    raise exception '0936: approval_apply_terminal''s final refusal was not found — add the hr_advances branch by hand.';
  end if;
  execute replace(v_def, v_anchor, v_branch || v_anchor);
end $$;

-- ─── 4. The flow: the Time Off ladder ───────────────────────────────────────

insert into public.approval_flows (workflow_key, flow_name, description, criteria, steps, priority, is_active)
select 'hr_advance_request', 'Advance Request — default',
       'Every salary advance request goes to the department HOD, who approves or rejects it — or sends it to the HR Manager, who may send it on to the ED. Whoever approves closes it.',
       '{}'::jsonb,
       '[
         {"step_order":1,"step_key":"hod","step_type":"review","step_label":"Department HOD","approver_resolver":"hr_department_head"},
         {"step_order":2,"step_key":"hr_manager","step_type":"review","step_label":"HR Manager","approver_resolver":"hr_manager"},
         {"step_order":3,"step_key":"ed","step_type":"final","step_label":"ED","approver_resolver":"hr_executive_director"}
       ]'::jsonb,
       900, true
 where not exists (select 1 from public.approval_flows x where x.workflow_key = 'hr_advance_request');

-- The HR ladder's own rules (approve closes, forward, next stage) name their
-- workflows; add this one beside 'timeoff_encashment' in each, from the LIVE body.
do $$
declare
  fn    text;
  v_def text;
begin
  foreach fn in array array[
    'public.hr_approval_approve_closes()',
    'public.hr_approval_forward(uuid, text)',
    'public.hr_approval_next_stage(uuid)'
  ] loop
    begin
      v_def := pg_get_functiondef(fn::regprocedure);
    exception when undefined_function then
      raise notice '0936: % not found — skipped', fn;
      continue;
    end;
    continue when position('''hr_advance_request''' in v_def) > 0;  -- already patched
    if position('''timeoff_encashment''' in v_def) = 0 then
      raise exception '0936: % names no ''timeoff_encashment'' to sit beside — add hr_advance_request by hand.', fn;
    end if;
    execute replace(v_def, '''timeoff_encashment''', '''timeoff_encashment'', ''hr_advance_request''');
  end loop;
end $$;

-- ─── 5. Payroll recovery ────────────────────────────────────────────────────

alter table public.payroll_lines
  add column if not exists advance_deduction numeric(12,2) not null default 0;

create table if not exists public.hr_advance_recoveries (
  id               uuid primary key default gen_random_uuid(),
  advance_id       uuid not null references public.hr_advances(id) on delete cascade,
  payroll_run_id   uuid not null references public.payroll_runs(id) on delete cascade,
  payroll_line_id  uuid not null references public.payroll_lines(id) on delete cascade,
  amount           numeric(14,2) not null check (amount > 0),
  settled          boolean not null default false,
  created_at       timestamptz not null default now(),
  created_by       uuid default auth.uid(),
  unique (advance_id, payroll_line_id)
);
comment on table public.hr_advance_recoveries is
  '0936 — one instalment cut from one payroll line. Settled into hr_advances.repaid_amount when the run is approved.';
create index if not exists idx_hr_adv_rec_run on public.hr_advance_recoveries(payroll_run_id);

alter table public.hr_advance_recoveries enable row level security;
drop policy if exists hr_advance_recoveries_read on public.hr_advance_recoveries;
create policy hr_advance_recoveries_read on public.hr_advance_recoveries for select to authenticated
  using (public.has_permission('hr_payroll', 'view'));
grant select on public.hr_advance_recoveries to authenticated;

-- Cut each open advance's instalment from the run's lines. Idempotent: it puts
-- back what it cut before, then cuts again.
create or replace function public._hr_payroll_apply_advances(p_run_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ln    record;
  a     record;
  v_cut numeric;
  v_tot numeric;
  v_room numeric;
begin
  delete from public.hr_advance_recoveries where payroll_run_id = p_run_id and not settled;
  for ln in
    select l.id, l.staff_id, l.worker_id, l.actual_net, l.advance_deduction, r.period_end
      from public.payroll_lines l
      join public.payroll_runs r on r.id = l.payroll_run_id
     where l.payroll_run_id = p_run_id
       and coalesce(l.staff_id, l.worker_id) is not null
  loop
    v_tot  := 0;
    v_room := greatest(coalesce(ln.actual_net, 0) + coalesce(ln.advance_deduction, 0), 0);
    for a in
      select h.id, h.amount, h.repaid_amount, coalesce(h.instalment_amount, h.amount) as inst,
             coalesce((select sum(x.amount) from public.hr_advance_recoveries x
                        where x.advance_id = h.id and not x.settled), 0) as held
        from public.hr_advances h
       where h.employee_id = coalesce(ln.staff_id, ln.worker_id)
         and h.employee_type = case when ln.staff_id is not null then 'staff' else 'worker' end
         and h.status in ('open', 'repaying')
         and coalesce(h.recover_from, h.advance_date, '1900-01-01'::date) <= ln.period_end
       order by coalesce(h.recover_from, h.advance_date), h.created_at
    loop
      v_cut := least(a.inst, a.amount - a.repaid_amount - a.held, v_room - v_tot);
      continue when v_cut <= 0;
      insert into public.hr_advance_recoveries (advance_id, payroll_run_id, payroll_line_id, amount)
      values (a.id, p_run_id, ln.id, round(v_cut, 2));
      v_tot := v_tot + round(v_cut, 2);
    end loop;
    update public.payroll_lines
       set actual_net        = round(coalesce(actual_net, 0) + coalesce(advance_deduction, 0) - v_tot, 2),
           total_net         = round(coalesce(total_net, 0) + coalesce(advance_deduction, 0) - v_tot, 2),
           advance_deduction = v_tot,
           details           = coalesce(details, '{}'::jsonb) || jsonb_build_object('advance', v_tot)
     where id = ln.id;
  end loop;
end $$;

create or replace function public.hr_payroll_apply_advances(p_run_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  if not public.has_permission('hr_payroll', 'edit') then raise exception 'Forbidden' using errcode = '42501'; end if;
  select status into v_status from public.payroll_runs where id = p_run_id;
  if v_status is null then raise exception 'Payroll run not found' using errcode = '23503'; end if;
  if v_status not in ('draft', 'calculated') then
    raise exception 'Advances can only be recovered in a draft or calculated run' using errcode = '55000';
  end if;
  perform public._hr_payroll_apply_advances(p_run_id);
end $$;

-- Approving the run makes the cut real: each recovery is added to its advance.
create or replace function public.hr_payroll_settle_advances(p_run_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare x record;
begin
  if not public.has_permission('hr_payroll', 'approve') then raise exception 'Forbidden' using errcode = '42501'; end if;
  for x in
    select advance_id, sum(amount) as amt from public.hr_advance_recoveries
     where payroll_run_id = p_run_id and not settled group by advance_id
  loop
    update public.hr_advances
       set repaid_amount = least(amount, repaid_amount + x.amt),
           status = case when repaid_amount + x.amt >= amount then 'closed' else 'repaying' end
     where id = x.advance_id;
  end loop;
  update public.hr_advance_recoveries set settled = true where payroll_run_id = p_run_id and not settled;
end $$;

-- 0629's fine applier, unchanged but for the advance: the net it writes is also
-- net of the advance instalment, so re-applying fines keeps the cut.
create or replace function public._hr_payroll_apply_fines(p_run_id uuid, p_staff_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_pct numeric := coalesce((select max_fine_pct from public.payroll_settings limit 1), 25);
begin
  with lines as (
    select l.id, l.staff_id, l.actual_gross, l.esi, l.pf, l.extra_wage,
           r.period_start, r.period_end
      from public.payroll_lines l
      join public.payroll_runs r on r.id = l.payroll_run_id
     where l.payroll_run_id = p_run_id
       and l.staff_id is not null
       and (p_staff_id is null or l.staff_id = p_staff_id)
  ),
  agg as (
    select ln.id,
           coalesce(sum(f.fine_amount), 0)::numeric as fines,
           coalesce(jsonb_agg(f.code order by f.code) filter (where f.id is not null), '[]'::jsonb) as codes,
           greatest(least(round(ln.actual_gross * v_pct / 100, 2),
                          ln.actual_gross - ln.esi - ln.pf), 0) as cap
      from lines ln
      left join public.hr_staff_fine_deductions f
        on f.staff_id = ln.staff_id
       and f.status = 'approved'
       and f.deduction_month between date_trunc('month', ln.period_start)::date and ln.period_end
     group by ln.id, ln.actual_gross, ln.esi, ln.pf
  )
  update public.payroll_lines l
     set fine_deduction = least(a.fines, a.cap),
         fine_over_cap  = greatest(a.fines - a.cap, 0),
         fine_review    = a.fines > a.cap,
         actual_net     = round(l.actual_gross - l.esi - l.pf - least(a.fines, a.cap) - l.advance_deduction, 2),
         total_net      = round(l.actual_gross - l.esi - l.pf - least(a.fines, a.cap) - l.advance_deduction + l.extra_wage, 2),
         details        = coalesce(l.details, '{}'::jsonb)
                          || jsonb_build_object('fines', a.codes, 'fine_cap_pct', v_pct)
    from agg a
   where l.id = a.id;
end $$;

-- ─── 6. GL: Staff Advances ──────────────────────────────────────────────────

insert into public.gl_accounts (code, name, account_type)
select '1150', 'Staff Advances', 'asset'
 where not exists (select 1 from public.gl_accounts where code = '1150');

-- ─── 7. Allowances & Deductions: the type from a master ─────────────────────

alter table public.hr_adjustments
  add column if not exists allowance_id uuid references public.allowances(id),
  add column if not exists deduction_id uuid references public.deductions(id);

-- ─── 8. RLS ────────────────────────────────────────────────────────────────

-- An employee reads their own advances; an HOD reads their department's (they
-- are asked to approve them). HR's existing read stands beside these.
drop policy if exists hr_advances_read_own on public.hr_advances;
create policy hr_advances_read_own on public.hr_advances for select to authenticated
  using (employee_type = 'staff' and employee_id = public.timeoff_my_staff_id());

drop policy if exists hr_advances_read_hod on public.hr_advances;
create policy hr_advances_read_hod on public.hr_advances for select to authenticated
  using (public.hr_i_am_hod_of(case when employee_type = 'staff' then employee_id end,
                               case when employee_type = 'worker' then employee_id end));

-- Pay Setup is HR's screen: HR's edit right may write the three pay masters.
do $$
declare t text;
begin
  foreach t in array array['allowances', 'deductions', 'advance_loan_types'] loop
    execute format('drop policy if exists %1$s_insert on public.%1$s', t);
    execute format('drop policy if exists %1$s_update on public.%1$s', t);
    execute format('drop policy if exists %1$s_delete on public.%1$s', t);
    execute format($f$
      create policy %1$s_insert on public.%1$s for insert to authenticated
        with check (public.has_permission('masters','create') or public.has_permission('hr_payroll','edit'));
      create policy %1$s_update on public.%1$s for update to authenticated
        using (public.has_permission('masters','edit') or public.has_permission('hr_payroll','edit'))
        with check (public.has_permission('masters','edit') or public.has_permission('hr_payroll','edit'));
      create policy %1$s_delete on public.%1$s for delete to authenticated
        using (public.has_permission('masters','delete') or public.has_permission('hr_payroll','delete'));
    $f$, t);
  end loop;
end $$;

-- ─── Grants ─────────────────────────────────────────────────────────────────

revoke all on function public.hr_advance_request(uuid, uuid, uuid, numeric, integer, date, text) from public, anon;
revoke all on function public.hr_advance_withdraw(uuid, text)                                   from public, anon;
revoke all on function public.hr_advance_apply_decision(uuid, text, uuid, text, timestamptz)    from public, anon, authenticated;
revoke all on function public._hr_payroll_apply_advances(uuid)                                   from public, anon, authenticated;
revoke all on function public.hr_payroll_apply_advances(uuid)                                    from public, anon;
revoke all on function public.hr_payroll_settle_advances(uuid)                                   from public, anon;
grant execute on function public.hr_advance_request(uuid, uuid, uuid, numeric, integer, date, text) to authenticated;
grant execute on function public.hr_advance_withdraw(uuid, text)                                   to authenticated;
grant execute on function public.hr_payroll_apply_advances(uuid)                                   to authenticated;
grant execute on function public.hr_payroll_settle_advances(uuid)                                  to authenticated;
