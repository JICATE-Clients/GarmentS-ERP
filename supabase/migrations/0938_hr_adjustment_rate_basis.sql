-- 0938 — Per Day / Per Month on a person's allowance (user 2026-11-26, Salary Registry ▸
-- Allowances: "we need to add per day or per month drop down").
--
-- ADDITIVE ONLY: one nullable-free column with a default, so every existing row reads
-- 'month' (what an amount meant before) and nothing is rewritten or removed.
alter table public.hr_adjustments
  add column if not exists rate_basis text not null default 'month';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'hr_adjustments_rate_basis_check'
  ) then
    alter table public.hr_adjustments
      add constraint hr_adjustments_rate_basis_check check (rate_basis in ('day', 'month'));
  end if;
end $$;

notify pgrst, 'reload schema';
