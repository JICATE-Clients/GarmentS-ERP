-- 0937 — District and State on both of a person's addresses (user 2026-11-24: "in address
-- add district and state field as well").
--
-- Four plain text columns on each person table, beside the City / Pin 0535 added. Text,
-- not a FK to a state master: the address is what the person wrote on their form, and the
-- other six address columns are text for the same reason. Nullable, no default — every
-- existing row simply has none yet. Nothing else changes; the existing RLS on `staff` and
-- `workers` covers new columns as it covers the old ones.

alter table public.staff
  add column if not exists perm_district text,
  add column if not exists perm_state    text,
  add column if not exists corr_district text,
  add column if not exists corr_state    text;

alter table public.workers
  add column if not exists perm_district text,
  add column if not exists perm_state    text,
  add column if not exists corr_district text,
  add column if not exists corr_state    text;
