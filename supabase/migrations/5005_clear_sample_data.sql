-- ============================================================================
-- 5005 — clear Raagam's sample / legacy master rows (GarmentS only)
-- ============================================================================
-- The migration replay inserted rows the migrations carry: system setup the
-- app needs (KEPT, not touched here) and Raagam's own trade/master data —
-- legacy imports keyed to Raagam's old system, real party names, test staff.
-- This file removes only the REMOVE group of scripts/out/seed-rows.md
-- (review: 2026-12-03). GarmentS then gets made-up demo masters instead.
--
-- Not touched: the ASK group (system processes on the fabric-stage routes and
-- process_fabric_stages, ta_department_assigns / _lines, cmt_processes,
-- production_lines) and everything in KEEP.
--
-- Each delete names its table and checks the number of rows it removed
-- against the count taken at review time. If the data has moved since, the
-- whole file fails and nothing is removed — re-review instead of forcing it.
-- Children before parents throughout.
-- ============================================================================

do $$
declare n int;
begin
  -- 1. Grants on the retired 'planning' module (from retired 0007/0012). No
  --    policy or function uses 'planning' since 5003; only the dead Planning
  --    screens do. The 6 permission rows themselves stay.
  delete from public.role_permissions rp
   using public.permissions pm
   where pm.id = rp.permission_id and pm.module = 'planning';
  get diagnostics n = row_count;
  if n <> 24 then raise exception '5005: role_permissions (planning) expected 24, got %', n; end if;

  -- 2. Material attributes (0294 pack/sew import) — children of categories.
  delete from public.material_attributes;
  get diagnostics n = row_count;
  if n <> 89 then raise exception '5005: material_attributes expected 89, got %', n; end if;

  -- 3. Categories (0288 seed, legacy dates 2014–2020).
  delete from public.categories;
  get diagnostics n = row_count;
  if n <> 89 then raise exception '5005: categories expected 89, got %', n; end if;

  -- 4. Compositions (0292 fabric import).
  delete from public.compositions;
  get diagnostics n = row_count;
  if n <> 150 then raise exception '5005: compositions expected 150, got %', n; end if;

  -- 5. Commodities (0298 legacy import).
  delete from public.commodities;
  get diagnostics n = row_count;
  if n <> 5 then raise exception '5005: commodities expected 5, got %', n; end if;

  -- 6. Components (0228 copy of legacy lookups + 0296 legacy import; 511
  --    carry legacy creators such as SANTHOSH, RAJU, SAKTHI).
  delete from public.components;
  get diagnostics n = row_count;
  if n <> 685 then raise exception '5005: components expected 685, got %', n; end if;

  -- 7. Processes from the 0294 legacy import — every process EXCEPT the ones
  --    the fabric/yarn stage logic relies on (on a process_fabric_stages route,
  --    or carrying a system flag). Those 58 are in the ASK group and stay.
  delete from public.processes p
   where not (p.id in (select process_id from public.process_fabric_stages)
              or p.is_knitting or p.is_dyeing or p.is_print
              or p.is_cloth_purchase or p.is_unravelling or p.is_conversion);
  get diagnostics n = row_count;
  if n <> 385 then raise exception '5005: processes expected 385, got %', n; end if;

  -- 8. Legacy yarn lookups (111 yarn counts, 12 yarn purities; legacy creators
  --    SELVARAJ, RANGASAMY, admin …). Every other config_lookups kind stays.
  delete from public.config_lookups where kind in ('yarn_count', 'yarn_purity');
  get diagnostics n = row_count;
  if n <> 123 then raise exception '5005: config_lookups (yarn) expected 123, got %', n; end if;

  -- 9. Test staff from 0551 / 0553 (TST-CUT-1, TST-SEW-1 …). Nothing points at them.
  delete from public.employees where code like 'TST-%';
  get diagnostics n = row_count;
  if n <> 16 then raise exception '5005: employees (TST-) expected 16, got %', n; end if;

  -- 10. Buyers seeded by 0004 (NEXT, ABASIC — real retailer names).
  delete from public.buyers where code in ('NEXT', 'ABASIC');
  get diagnostics n = row_count;
  if n <> 2 then raise exception '5005: buyers expected 2, got %', n; end if;

  -- 11. Vendors seeded by 0008 / 0620 (real-looking supplier names).
  delete from public.vendors where code in ('VEN-0001', 'VEN-0002', 'VEN-0003');
  get diagnostics n = row_count;
  if n <> 3 then raise exception '5005: vendors expected 3, got %', n; end if;
end $$;
