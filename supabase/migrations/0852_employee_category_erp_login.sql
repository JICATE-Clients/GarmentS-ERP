-- ===========================================================================
-- 0852 — an Employee Category says whether its people get an ERP login.
--
-- Users & Access ▸ Users ▸ Not invited listed every active Staff row — 56 on
-- 2026-11-16 — security guards, the warden and drivers among them (client
-- 2026-11-16: "factory workers do not need ERP logins, and their presence
-- pollutes the invite list"). The 190 floor workers were never the problem:
-- they live in `workers`, which this screen does not read. What was missing
-- is a way to say "this KIND of staff never signs in".
--
-- ## A FLAG ON THE CATEGORY, NOT A LIST OF DESIGNATIONS IN CODE
--
-- The spec sketched `designation NOT IN ('SEWING OPERATOR', …)`. A name list
-- in a query breaks the day HR renames a row, and it puts an HR decision in a
-- developer's hands. The category is already how HR groups people (it decides
-- their timings, 0774), so the decision lives there and HR can change it on
-- Master Data ▸ HR ▸ Employee Category.
--
-- ## WHAT THE FLAG DOES AND DOES NOT DO
--
-- It takes a person with NO login off the Not invited tab and out of the
-- listing. Someone who already has a login stays listed whatever their
-- category: hiding a working login is how it would stop being managed. It is
-- not a permission — nothing in RLS or `has_permission` reads it.
--
-- Default TRUE, so every existing category keeps behaving as before except
-- the two set below. Checked before writing (2026-11-16): SECURITY STAFFS
-- holds 11 active staff, DRIVERS 5; none of the 15 not-invited among them
-- has a login.
-- ===========================================================================

alter table public.employee_categories
  add column if not exists erp_login boolean not null default true;

comment on column public.employee_categories.erp_login is
  'Do people in this category get an ERP login? FALSE keeps them off Users & '
  'Access ▸ Users (Not invited) unless they already have one (0852). Not a '
  'permission — nothing in RLS reads it.';

update public.employee_categories
   set erp_login = false
 where upper(trim(name)) in ('SECURITY STAFFS', 'DRIVERS');
