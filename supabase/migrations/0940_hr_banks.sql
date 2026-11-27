-- 0940 — HR's own list of BANK NAMES for staff and worker salary accounts
-- (user 2026-11-27, Bank Details: "it is bringing something from master, not needed here
-- … when we click the drop down there should be + button, they can add themselves the bank
-- names, if they want delete also").
--
-- WHY NOT public.banks. That master is the company's own trading banks (a type and a branch
-- list each, used by Customer, Consignee and Applicant), and adding to it needs Master Data
-- rights an HR user does not hold. A salary account only needs the bank's NAME, so HR keeps
-- its own short list here, maintained straight from the Bank dropdown under hr_payroll.
--
-- location-scope: exempt -- one list of bank names shared by every unit, like a master.
--
-- Additive only: a new table and a new nullable column. hr_bank_accounts.bank_id (→ banks)
-- is left exactly as it is; nothing is dropped or rewritten.

create table if not exists public.hr_banks (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (btrim(name) <> ''),
  inactive   boolean not null default false,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null
);

-- One spelling per bank, whatever the case.
create unique index if not exists hr_banks_name_uq on public.hr_banks (upper(btrim(name)));

alter table public.hr_banks enable row level security;

drop policy if exists hr_banks_read on public.hr_banks;
create policy hr_banks_read on public.hr_banks for select to authenticated
  using (public.has_permission('hr_payroll', 'view'));

drop policy if exists hr_banks_insert on public.hr_banks;
create policy hr_banks_insert on public.hr_banks for insert to authenticated
  with check (public.has_permission('hr_payroll', 'edit'));

drop policy if exists hr_banks_update on public.hr_banks;
create policy hr_banks_update on public.hr_banks for update to authenticated
  using (public.has_permission('hr_payroll', 'edit'))
  with check (public.has_permission('hr_payroll', 'edit'));

drop policy if exists hr_banks_delete on public.hr_banks;
create policy hr_banks_delete on public.hr_banks for delete to authenticated
  using (public.has_permission('hr_payroll', 'edit'));

grant select, insert, update, delete on public.hr_banks to authenticated;

-- The account's bank, from the list above. `on delete set null`: removing a bank name
-- never deletes anyone's account (the screen only deletes a name nobody uses; one in use
-- is switched off instead).
alter table public.hr_bank_accounts
  add column if not exists hr_bank_id uuid references public.hr_banks(id) on delete set null;

notify pgrst, 'reload schema';
