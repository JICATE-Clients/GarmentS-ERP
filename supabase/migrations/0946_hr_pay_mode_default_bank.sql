-- 0946 — Pay Mode defaults to BANK (user 2026-11-27: "pay mode can be default in bank";
-- then "still pay mode default shows cash").
--
-- WHY THE SCREEN ALONE COULD NOT DO IT. 0534 (staff) and 0553 (workers) declared
-- `pay_mode text not null default 'Cash'`, so every record was born Cash without anyone
-- choosing it — on the day this was written all 103 staff and 190 workers read Cash, and
-- not one of them had a bank account number on file. A screen default never fires for a
-- column that is never null.
--
-- 1. New records: the column default becomes 'Bank'.
-- 2. Existing records: 'Cash' becomes 'Bank' ONLY where the person has no row in
--    hr_bank_accounts at all — i.e. the value is still the untouched default. Anyone whose
--    bank details have been started is left exactly as they are, so a Cash someone chose
--    once those exist is never overwritten. Nothing is deleted; the check
--    ('Cash','Bank') is unchanged.

alter table public.staff   alter column pay_mode set default 'Bank';
alter table public.workers alter column pay_mode set default 'Bank';

update public.staff s
   set pay_mode = 'Bank'
 where s.pay_mode = 'Cash'
   and not exists (select 1 from public.hr_bank_accounts b where b.staff_id = s.id);

update public.workers w
   set pay_mode = 'Bank'
 where w.pay_mode = 'Cash'
   and not exists (select 1 from public.hr_bank_accounts b where b.worker_id = w.id);

notify pgrst, 'reload schema';
