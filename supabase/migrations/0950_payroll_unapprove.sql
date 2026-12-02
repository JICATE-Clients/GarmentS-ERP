-- 0950 — UNAPPROVE A PAYROLL RUN (user 2026-12-02: "add unapprove button").
--
-- A run may go back from APPROVED to CALCULATED, and only from there: once it is LOCKED its
-- journal is in the accounts, so a mistake after that is corrected in the next month's run.
--
-- The one thing approval writes outside the run is the advance repayments (0936,
-- hr_payroll_settle_advances): each instalment this run cut is added to the advance's
-- repaid_amount, and an advance that reaches its amount is closed. Unapprove takes back
-- EXACTLY those instalments — the run's settled hr_advance_recoveries rows — so no advance
-- is counted twice when the run is approved again. Nothing is deleted; the recoveries stay,
-- marked unsettled, and a Recalculate rebuilds them as it always does.

begin;

create or replace function public.hr_payroll_unsettle_advances(p_run_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $f$
declare
  x record;
begin
  if not public.has_permission('hr_payroll', 'approve') then
    raise exception 'Forbidden' using errcode = '42501';
  end if;
  if not exists (select 1 from public.payroll_runs r where r.id = p_run_id and r.status = 'approved') then
    raise exception 'Only an approved run can be unapproved';
  end if;

  for x in
    select advance_id, sum(amount) as amt
      from public.hr_advance_recoveries
     where payroll_run_id = p_run_id and settled
     group by advance_id
  loop
    update public.hr_advances
       set repaid_amount = greatest(repaid_amount - x.amt, 0),
           status = case
                      when status = 'cancelled' then status
                      when greatest(repaid_amount - x.amt, 0) > 0 then 'repaying'
                      else 'open'
                    end
     where id = x.advance_id;
  end loop;

  update public.hr_advance_recoveries
     set settled = false
   where payroll_run_id = p_run_id and settled;
end
$f$;

revoke all on function public.hr_payroll_unsettle_advances(uuid) from public, anon;
grant execute on function public.hr_payroll_unsettle_advances(uuid) to authenticated;

commit;

-- VERIFY (read-only; run after):
--   select proname, proacl from pg_proc where proname = 'hr_payroll_unsettle_advances';
--     → one row; proacl has authenticated=X and no anon / bare =X
