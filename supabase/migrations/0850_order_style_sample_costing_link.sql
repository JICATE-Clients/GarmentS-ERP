-- 0850 — Order Entry ▸ Style line ▸ "Fetch from Approved Sample / Costing"
--
-- The spec (2026-11-16, Sample/Costing → Order Entry) bases a production order's
-- style line on the buyer-approved SAMPLE COSTING it was quoted from. That link
-- is what three later readers need and none can reconstruct:
--
--   * Order Entry         prefills the style, its fabrics and trims from it;
--   * Material BOM        offers the sample's trims as the accessory plan;
--   * Order Budget / MD   prices from it and compares the budget against it
--                         ("did production cost escalate past the quote?").
--
-- WHY A NEW COLUMN, NOT `approved_sample_id`. That column (0461) references the
-- LEGACY `samples` table, which has zero rows and is written by nothing — Sample
-- Entry (0683) moved samples onto `opportunities` / `styles`, and a sample's
-- costing is `cost_sheets` with costing_type = 'sample' (0688). Repointing the
-- old FK would silently change the meaning of a column three readers already
-- diff and display; a second, correctly-named column is the honest shape.
--
-- POINTS AT THE COST SHEET VERSION, NOT THE CHAIN. A costing's revisions share
-- `code` and differ by `version`; the order is based on the one the buyer
-- approved, so the FK names that row. `on delete set null`: a costing is only
-- deletable while it is a draft (isDeletableStatus), so in practice it never
-- fires — but if it did, the order must survive losing its reference.
--
-- No backfill: nothing links an existing order to a costing today, and
-- inventing one would be a guess written into the record.

alter table public.garment_order_amendment_styles
  add column if not exists sample_cost_sheet_id uuid
    references public.cost_sheets(id) on delete set null;

create index if not exists idx_goas_sample_cost_sheet
  on public.garment_order_amendment_styles (sample_cost_sheet_id);

comment on column public.garment_order_amendment_styles.sample_cost_sheet_id is
  'The APPROVED sample costing (cost_sheets, costing_type = ''sample'') this '
  'style line was based on. Prefills Order Entry / Material BOM / Budget and is '
  'the MD approval''s "Sample Quote" baseline. NULL = not based on a sample.';
