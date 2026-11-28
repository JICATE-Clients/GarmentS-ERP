-- 0948 — CUG (Closed User Group, the company-issued mobile) on a staff / worker record
-- (user 2026-11-28: "cug number needs to be added in employment details, yes or no drop
-- down, yes means number need to type").
--
-- `has_cug` is the Yes / No; `cug_number` the 10-digit mobile, kept only while it is Yes
-- (the screen clears it on No). Additive: two nullable-safe columns per table, nothing
-- rewritten or dropped.

alter table public.staff
  add column if not exists has_cug    boolean not null default false,
  add column if not exists cug_number text
    check (cug_number is null or cug_number ~ '^[0-9]{10}$');

alter table public.workers
  add column if not exists has_cug    boolean not null default false,
  add column if not exists cug_number text
    check (cug_number is null or cug_number ~ '^[0-9]{10}$');

notify pgrst, 'reload schema';
