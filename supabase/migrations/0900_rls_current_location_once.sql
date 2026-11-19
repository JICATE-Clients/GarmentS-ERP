-- 0900 — THE UNIT CHECK ASKS "WHICH UNIT AM I IN?" ONCE PER QUERY, NOT PER ROW
-- (2026-11-19, Home / app speed — after 0880 and 0890).
--
-- 321 policies (every unit-scoped table) read `is_current_location(location_id)`.
-- That function recomputes the caller's current unit for EVERY ROW — every
-- unit's access check plus the profile, then access again — about 1 ms a row:
-- sales_orders, 87 rows, 115 ms for one read. The answer to "which unit am I
-- in?" cannot change between rows, so it is now asked once per query:
--
--   is_current_location(X)  →  COALESCE((X = (SELECT current_location())), false)
--
-- Same meaning, exactly:
--   * current_location() only ever returns a unit the caller has access to,
--     so is_current_location's extra has_location_access() check is implied;
--   * a NULL unit, or no current unit, compares NULL — COALESCE makes it the
--     plain FALSE the old function returned, so NOT (…) behaves the same too.
-- The same sales_orders read: 1.4 ms, the identical 87 rows (and the identical
-- 31 under NOT).
--
-- PROVED BEFORE APPLYING: every affected USING / WITH CHECK expression was
-- evaluated old-vs-new in ONE scan, for five real logins (two Super Admins,
-- unit-scoped ALL, HR+Pulse, Pulse): 1,595 comparisons over 12,088 rows,
-- 0 differences, 0 errors.
--
-- NOT CHANGED HERE: the lv_*() / has_order_access() / has_amendment_access()
-- helpers still call is_current_location() inside, once per row — a parent
-- lookup is per row by nature. Making that cheap needs current_location()
-- cached per transaction, a separate decision.
--
-- A new policy should write the unit check in the new shape from the start.

set local lock_timeout = '5s';

do $d$
declare r record; nq text; nw text; stmt text; k int := 0;
  pat constant text := '\mis_current_location\(([a-z_][a-z0-9_.]*)\)';
  rep constant text := 'COALESCE((\1 = ( SELECT current_location() AS current_location)), false)';
begin
  for r in
    select c.relname, p.polname,
           pg_get_expr(p.polqual, p.polrelid) as q,
           pg_get_expr(p.polwithcheck, p.polrelid) as w
    from pg_policy p
    join pg_class c on c.oid = p.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
  loop
    nq := regexp_replace(r.q, pat, rep, 'g');
    nw := regexp_replace(r.w, pat, rep, 'g');
    if nq is distinct from r.q or nw is distinct from r.w then
      stmt := format('alter policy %I on public.%I', r.polname, r.relname);
      if nq is distinct from r.q then stmt := stmt || ' using (' || nq || ')'; end if;
      if nw is distinct from r.w then stmt := stmt || ' with check (' || nw || ')'; end if;
      execute stmt;
      k := k + 1;
    end if;
  end loop;
  raise notice '0900: % policies rewritten', k;
end $d$;
