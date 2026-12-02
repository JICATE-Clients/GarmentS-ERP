-- 0950 — THE PERFORMANCE ADVISOR'S WARNINGS, NOTHING ELSE (2026-11-30, database plan:
-- "targeted indexes"). NOT APPLIED — for review; applied only in a review slot with
-- the user's go-ahead.
--
-- The plan asked for new composite / partial indexes. Supabase's performance advisor
-- (read in full on 2026-11-30, 507,647 characters) says the opposite is true here:
--   641 indexes have NEVER been used   — the database is over-indexed, not under;
--   906 foreign keys have no index      — INFO only; the tables are tiny (largest
--                                          app table ~12k rows), so nothing is slow;
--   3 duplicate indexes                 — WARN  → section 1;
--   1 RLS policy re-evaluating auth.uid() per row — WARN → section 2;
--   87 tables with two permissive policies for one action — WARN, left for a review
--      of its own: merging policies changes who may see what, so it is not a
--      mechanical fix.
-- So this adds NO index. It removes three exact duplicates (each pair is the same
-- btree on the same single column) and fixes the one per-row auth call.

-- ---------------------------------------------------------------------------
-- 1. Duplicate indexes — keep the one the planner uses (pg_stat_user_indexes,
--    2026-11-30). No constraint is backed by any of the three being dropped.
-- ---------------------------------------------------------------------------
-- garment_order_amendments(customer_id): keep garment_order_amendments_customer_id_idx
-- (1,280 scans); idx_goa_buyer has 0.
drop index if exists public.idx_goa_buyer;

-- sample_costing_consumptions(cost_sheet_id): keep idx_scc_sheet (1 scan);
-- idx_sample_cons_cs has 0.
drop index if exists public.idx_sample_cons_cs;

-- knitting_receipt_fabrics(knit_fabric_id): neither has been used yet; keep the
-- descriptively named knitting_receipt_fabrics_knit_fabric_idx.
drop index if exists public.idx_krcf_fabric;

-- ---------------------------------------------------------------------------
-- 2. comm_channel_creators_read (0874): auth.uid() wrapped in (select …) so it is
--    evaluated once per statement, not once per row (AGENTS memory "RLS: wrap
--    constant calls in (select …)", 0880 / 0890). Same roles, same command, same
--    meaning — live definition checked with pg_policy before writing this.
-- ---------------------------------------------------------------------------
drop policy if exists comm_channel_creators_read on public.comm_channel_creators;
create policy comm_channel_creators_read on public.comm_channel_creators
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_super_admin()));

-- ---------------------------------------------------------------------------
-- VERIFY after applying (read-only):
--   select indexrelid::regclass from pg_index
--    where indexrelid::regclass::text in ('idx_goa_buyer','idx_sample_cons_cs','idx_krcf_fabric');  -- 0 rows
--   select pg_get_expr(polqual, polrelid) from pg_policy
--    where polname = 'comm_channel_creators_read';  -- shows ( SELECT auth.uid() …)
--   then re-run the performance advisor: duplicate_index and auth_rls_initplan gone.
-- ---------------------------------------------------------------------------
