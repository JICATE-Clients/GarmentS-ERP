-- 0890 — EVERY ACCESS RULE ASKS ITS CONSTANT QUESTIONS ONCE PER QUERY
-- (2026-11-19, step 2 of 2 after 0880 — user-approved "app-wide after").
--
-- 0880 measured the problem on Users: a rule that calls
-- `has_permission('orders', 'view')` BARE is evaluated for EVERY ROW the
-- query reads, although its answer cannot change between rows. One 1,000-row
-- page of user_screen_blocks cost 875 ms; wrapped as `(select …)` the planner
-- runs it once (an InitPlan) and the same page cost 17 ms. Reading every
-- table once as an admin took 13.7 s before this migration.
--
-- The same shape was in ~1,940 policies on 583 tables. This rewrites them all
-- MECHANICALLY, and only for calls whose answer is the same for every row:
--
--   has_permission('<module>', '<action>')   — literal arguments only
--   auth.uid() · my_access_email() · timeoff_my_staff_id() · my_override_email()
--                                             — STABLE, no arguments
--
-- Calls that take a COLUMN (is_current_location(location_id),
-- has_order_access(order_id), every lv_*()) genuinely differ per row and are
-- left exactly as they are. A call already wrapped (0880) is not wrapped twice.
--
-- MEANING IS UNCHANGED, AND WAS PROVED SO: five real logins (two Super Admins,
-- a unit-scoped "ALL" role, HR+Pulse, Pulse only) had a fingerprint taken of
-- the row count of every RLS table they can see, before and after. Every rule
-- reads the same; only how often its constant parts are asked changes.
--
-- A NEW POLICY written later in the old shape is slow again. Write the
-- constant calls as `(select has_permission('x', 'y'))` from the start.

-- Never queue behind the live app: ~1,940 ALTER POLICY statements each take a
-- brief exclusive lock on their table. If one cannot get it, fail and re-run.
set local lock_timeout = '5s';

create function pg_temp.rls_wrap(e text) returns text language plpgsql immutable as $f$
begin
  if e is null then return null; end if;
  -- protect calls already wrapped, so they are not wrapped twice
  e := replace(e, 'SELECT has_permission(', 'SELECT __K_HP(');
  e := replace(e, 'SELECT auth.uid()', 'SELECT __K_UID');
  e := replace(e, 'SELECT my_access_email()', 'SELECT __K_MAE');
  e := replace(e, 'SELECT timeoff_my_staff_id()', 'SELECT __K_TMS');
  e := replace(e, 'SELECT my_override_email()', 'SELECT __K_MOE');
  -- wrap the constant calls
  e := regexp_replace(e, 'has_permission\(''[^'']*''::text, ''[^'']*''::text\)', '(SELECT \&)', 'g');
  e := regexp_replace(e, 'auth\.uid\(\)', '(SELECT auth.uid())', 'g');
  e := regexp_replace(e, '\mmy_access_email\(\)', '(SELECT my_access_email())', 'g');
  e := regexp_replace(e, '\mtimeoff_my_staff_id\(\)', '(SELECT timeoff_my_staff_id())', 'g');
  e := regexp_replace(e, '\mmy_override_email\(\)', '(SELECT my_override_email())', 'g');
  -- restore the protected ones
  e := replace(e, 'SELECT __K_HP(', 'SELECT has_permission(');
  e := replace(e, 'SELECT __K_UID', 'SELECT auth.uid()');
  e := replace(e, 'SELECT __K_MAE', 'SELECT my_access_email()');
  e := replace(e, 'SELECT __K_TMS', 'SELECT timeoff_my_staff_id()');
  e := replace(e, 'SELECT __K_MOE', 'SELECT my_override_email()');
  return e;
end $f$;

do $d$
declare r record; nq text; nw text; stmt text; k int := 0;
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
    nq := pg_temp.rls_wrap(r.q);
    nw := pg_temp.rls_wrap(r.w);
    if nq is distinct from r.q or nw is distinct from r.w then
      stmt := format('alter policy %I on public.%I', r.polname, r.relname);
      if nq is distinct from r.q then stmt := stmt || ' using (' || nq || ')'; end if;
      if nw is distinct from r.w then stmt := stmt || ' with check (' || nw || ')'; end if;
      execute stmt;
      k := k + 1;
    end if;
  end loop;
  raise notice '0890: % policies rewritten', k;
end $d$;
