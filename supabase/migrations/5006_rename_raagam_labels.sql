-- ============================================================================
-- 5006 — the last three rows that said "Raagam" (GarmentS only)
-- ============================================================================
-- After 5005 only three rows in the whole database still named Raagam
-- (scripts/out/seed-rows.md, step 4). Renamed here, approved by the user
-- 2026-12-03:
--   * unit HO 'Raagam HO' -> 'Head Office'. The CODE stays HO: every rule,
--     counter and document number keys on the code. No code matches on the
--     name (grep of lib/ app/ components/ — one comment only), and
--     scripts/rebrand.mjs already maps the visible text to "Head Office".
--   * help-desk area I-ERP 'Raagam ERP' -> 'GarmentS ERP'.
--   * help-desk item I-ERP-ERROR: the search keyword 'raagam' removed; the
--     other 11 keywords stay.
-- Each update must touch exactly one row, or the file fails.
-- ============================================================================

do $$
declare n int;
begin
  update public.locations
     set name = 'Head Office', updated_at = now()
   where code = 'HO' and name = 'Raagam HO';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '5006: locations HO expected 1 row, got %', n; end if;

  update public.rh_catalog_areas
     set label = 'GarmentS ERP'
   where code = 'I-ERP' and label = 'Raagam ERP';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '5006: rh_catalog_areas I-ERP expected 1 row, got %', n; end if;

  update public.rh_catalog_items
     set synonyms = array_remove(synonyms, 'raagam')
   where code = 'I-ERP-ERROR' and 'raagam' = any(synonyms);
  get diagnostics n = row_count;
  if n <> 1 then raise exception '5006: rh_catalog_items I-ERP-ERROR expected 1 row, got %', n; end if;
end $$;
