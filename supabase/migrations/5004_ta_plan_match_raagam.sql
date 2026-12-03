-- ============================================================================
-- 5004 — TA Plan tables: match Raagam (GarmentS only)
-- ============================================================================
-- 0397 and 0401 are two independent rebuilds of the TA Plan tables (both
-- 2026-08-11). On Raagam 0401 cannot run after 0397 as written, so Raagam was
-- fixed by hand and kept 0401's trigger and index names only. The GarmentS
-- replay (overnight decision H) let both files run, so it holds both sets —
-- and, unlike Raagam, it lacks ta_plan_activities.updated_at.
--
-- That missing column is a real bug, not a naming difference:
-- trg_taplanact_updated runs set_updated_at() on every UPDATE of
-- ta_plan_activities, which assigns NEW.updated_at, so every update of a TA
-- Plan activity fails with "record "new" has no field "updated_at"".
--
-- Raagam (read-only check by the user, 2026-12-03) has:
--   triggers  ta_plan_activities.trg_taplanact_updated,
--             ta_plan_docs.trg_taplan_code, ta_plan_docs.trg_taplan_updated
--   indexes   idx_ta_plan_activities_status, idx_taplanact_plan,
--             idx_taplan_customer, idx_taplan_order, idx_taplan_style,
--             ta_plan_docs_code_key, ta_plan_docs_ta_style_id_idx
--   column    ta_plan_activities.updated_at timestamptz NOT NULL DEFAULT now()
--
-- The trigger functions (assign_code, set_updated_at) are NOT dropped: 567
-- other triggers use them.
-- ============================================================================

-- 0397's duplicate triggers (0401's trg_taplan_code / trg_taplan_updated do the same job).
drop trigger if exists trg_ta_plan_doc_code    on public.ta_plan_docs;
drop trigger if exists trg_ta_plan_doc_updated on public.ta_plan_docs;

-- 0397's duplicate indexes (each has a 0401 twin on the same column).
drop index if exists public.idx_ta_plan_activities_plan;   -- twin: idx_taplanact_plan
drop index if exists public.idx_ta_plan_docs_order;        -- twin: idx_taplan_order
drop index if exists public.idx_ta_plan_docs_customer;     -- twin: idx_taplan_customer
drop index if exists public.idx_ta_plan_docs_style;        -- twin: idx_taplan_style

-- The column trg_taplanact_updated needs.
alter table public.ta_plan_activities
  add column if not exists updated_at timestamptz not null default now();
