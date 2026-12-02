-- =============================================================================
-- 0955 — Which plan lines the approved sample filled (SAMPLE / TYPED tag)
--
-- User 2026-12-02 ("do", after the v2 mock-up
-- https://claude.ai/artifact/PcMB74PKTzfb4v8apxk2vC): each line on Accessories
-- Plan and Fabric Plan shows SAMPLE when the approved-sample fill wrote it and
-- TYPED otherwise, so the fill's work is visible on the lines themselves.
--
-- A FACT THE SCREEN CANNOT DERIVE. Both saves delete and re-insert their lines,
-- so "this line came from the fill" exists only in the browser at fill time —
-- without a column it is lost on the first Save.
--
-- NOT NULL DEFAULT false: every line saved before today reads TYPED, which is
-- the honest answer (nothing recorded otherwise). Both writers name the column.
-- The blank-row filters do not read it, so it can never make an untouched row
-- count as filled.
-- =============================================================================

alter table public.material_bom_amendment_items
  add column if not exists from_sample boolean not null default false;

alter table public.order_fabric_bom_manual_entries
  add column if not exists from_sample boolean not null default false;

comment on column public.material_bom_amendment_items.from_sample is
  'True when the approved-sample fill added or filled in this line (SAMPLE tag). 0955.';
comment on column public.order_fabric_bom_manual_entries.from_sample is
  'True when the approved-sample fill filled in this fabric entry (SAMPLE tag). 0955.';
