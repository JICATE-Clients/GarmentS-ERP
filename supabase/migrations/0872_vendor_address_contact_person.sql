-- 0872 — Vendor ▸ Address: who to talk to at this address.
--
-- The vendor spec (2026-11-19) asked for "Contact Person Name & Designation".
-- They live on the ADDRESS row, beside that address's phone and email, rather
-- than once on the vendor: a mill and its head office are reached through
-- different people, and the address row is already where "how to reach them"
-- is kept. Both optional — nothing that saves today stops saving.
--
-- Stored in capitals by the Zod schema (capsTextNullable), as every master
-- text value is; no backfill, the columns start empty.

alter table public.master_vendor_addresses
  add column if not exists contact_person text,
  add column if not exists designation    text;

comment on column public.master_vendor_addresses.contact_person is
  'Person to contact at this address (procurement / orders). Optional.';
comment on column public.master_vendor_addresses.designation is
  'That person''s designation, free text. Optional.';
