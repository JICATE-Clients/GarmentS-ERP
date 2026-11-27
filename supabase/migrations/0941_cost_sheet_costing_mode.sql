-- 0941 — A SAMPLE COSTING IS DIRECT OR CALCULATED (user 2026-11-27).
--
-- "Direct mean this screen will display and calculated mean the current
-- implemented screen will open." The costing's mode decides WHICH SCREEN it is
-- costed on:
--
--   direct      — the one-screen costing: grams per size typed, one Price / Kg
--                 typed per fabric, Garment processes · CMT · Trims · Overheads
--                 beside it, Price build down the left. No yarn + process build.
--   calculated  — the screen as built until today: Fabric and Cost & Quote tabs,
--                 each fabric's price built from yarn mix + processes, then loss.
--
-- Every costing saved before this is 'calculated' — that is the screen it was
-- costed on, so the default changes nothing for them.
--
-- Written by the app straight after `save_sample_costing` (the same way
-- `extra_charges` is), so that function is not re-created here. Only the screen
-- reads it; the figures do not depend on it — a Direct sheet's fabrics are saved
-- as direct-rate fabrics (`is_direct`), which every reader already prices.

alter table public.cost_sheets
  add column if not exists costing_mode text not null default 'calculated';

alter table public.cost_sheets
  drop constraint if exists cost_sheets_costing_mode_check;
alter table public.cost_sheets
  add constraint cost_sheets_costing_mode_check check (costing_mode in ('direct', 'calculated'));

comment on column public.cost_sheets.costing_mode is
  'Which screen the sample costing is costed on: direct (one screen, typed grams + Price/Kg) or calculated (yarn + process build-up). 0941.';
