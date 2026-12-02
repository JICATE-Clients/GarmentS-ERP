-- =============================================================================
-- 0953 — MOQ and Round To, per attribute row (Accessories Plan)
--
-- REVERSES 0452, ON THE USER'S WORD (2026-12-01): "MOQ / Round To for each
-- attribute item, which means we need to move it [into the] table for each
-- attribute item." Asked again with the consequence stated first — a minimum
-- applied per row buys it once per row (MOQ 500 on seven size rows buys 3,500,
-- where one purchase of 500 covered the line) — and the user chose per row.
-- 0451 / 0452 are the record of the first round trip; this is the second, and
-- it stands until a new decision.
--
-- ## WHAT EACH TABLE GETS, AND WHY BOTH
--
--   material_bom_amendment_item_slices   the OPERATOR'S figure for one row.
--                                       NULL inherits the line's own, exactly
--                                       as no_of_items / per_pieces / excess_pct
--                                       already do (`consumptionFor`).
--   material_bom_amendment_requirements  the figure the row was COMPUTED with —
--                                       resolved row ?? line, stored beside
--                                       required_qty the way excess_pct is
--                                       (0418's provenance rule). This is what
--                                       the purchase ceiling and the trims T&A
--                                       read (`finalQuantityByItem`), so the PO
--                                       gate applies the same per-row floor the
--                                       grid shows.
--
-- The LINE keeps its two columns: a line saved before today still carries its
-- value, and every row of it inherits that value until one is typed on the row.
-- A requirement row written before this migration holds NULL in both new
-- columns, and the ceiling then applies the line's value once per material as
-- before — so nothing already stored moves until its plan is saved again.
--
-- 0437 and 0451 asserted that a requirement row carries neither column. Those
-- assertions ran once, at their own apply; this file supersedes them.
-- =============================================================================

alter table public.material_bom_amendment_item_slices
  add column if not exists moq      numeric(14,3),
  add column if not exists round_to numeric(14,3);

alter table public.material_bom_amendment_item_slices
  drop constraint if exists chk_mba_slice_moq,
  drop constraint if exists chk_mba_slice_round_to;
alter table public.material_bom_amendment_item_slices
  add constraint chk_mba_slice_moq      check (moq is null or moq >= 0),
  add constraint chk_mba_slice_round_to check (round_to is null or round_to >= 0);

comment on column public.material_bom_amendment_item_slices.moq is
  'Minimum order quantity for THIS attribute row, in the purchase unit (0953). NULL inherits the line''s moq.';
comment on column public.material_bom_amendment_item_slices.round_to is
  'Round this row''s post-MOQ figure UP to a multiple of this (0953). NULL inherits the line''s round_to; 0 = no rounding.';

alter table public.material_bom_amendment_requirements
  add column if not exists moq      numeric(14,3),
  add column if not exists round_to numeric(14,3);

alter table public.material_bom_amendment_requirements
  drop constraint if exists chk_mba_req_moq,
  drop constraint if exists chk_mba_req_round_to;
alter table public.material_bom_amendment_requirements
  add constraint chk_mba_req_moq      check (moq is null or moq >= 0),
  add constraint chk_mba_req_round_to check (round_to is null or round_to >= 0);

comment on column public.material_bom_amendment_requirements.moq is
  'The minimum this row was computed with — row ?? line (0953). Read by finalQuantityByItem; NULL on rows written before 0953.';
comment on column public.material_bom_amendment_requirements.round_to is
  'The rounding step this row was computed with — row ?? line (0953). NULL on rows written before 0953.';

do $assert$
begin
  -- Nullable everywhere: NULL is how "inherit the line's" is said on a slice,
  -- and how "written before 0953" is said on a requirement row.
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name in ('material_bom_amendment_item_slices', 'material_bom_amendment_requirements')
       and column_name in ('moq', 'round_to')
       and is_nullable = 'NO'
  ) then
    raise exception '0953: a per-row moq/round_to was made NOT NULL';
  end if;

  if (
    select count(*) from information_schema.columns
     where table_schema = 'public'
       and table_name in ('material_bom_amendment_item_slices', 'material_bom_amendment_requirements')
       and column_name in ('moq', 'round_to')
  ) <> 4 then
    raise exception '0953: expected moq + round_to on both the slice and the requirement table';
  end if;

  -- The line keeps both: it is what an untyped row inherits.
  if (
    select count(*) from information_schema.columns
     where table_schema = 'public'
       and table_name = 'material_bom_amendment_items'
       and column_name in ('moq', 'round_to')
  ) <> 2 then
    raise exception '0953: the LINE lost moq or round_to — rows inherit from it';
  end if;
end $assert$;
