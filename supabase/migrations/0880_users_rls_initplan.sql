-- 0880 — THE USERS PAGE'S ACCESS RULES ASK ONCE PER QUERY, NOT ONCE PER ROW
-- (2026-11-19, "Users page still loading" — measured in the operator's Chrome).
--
-- Administration ▸ Users took ~11 s on the live site: first byte at 1.2 s, then
-- ~10 s of the server still working. Every policy below called
-- `has_permission('system_admin', …)` / `my_access_email()` / `auth.uid()`
-- BARE, which Postgres evaluates for EVERY ROW it reads. user_screen_blocks has
-- 10,390 rows, so one 1,000-row page of it cost 875 ms as a signed-in admin,
-- and the page reads eleven.
--
-- Wrapped as `(select …)` the planner runs each call ONCE per query (an
-- InitPlan) and the index can be used again: the same page drops to 52 ms. The
-- arguments are constants, so the answer cannot differ between rows — every
-- rule below means exactly what it meant before, word for word. Only HOW
-- OFTEN it is asked changes.
--
-- This is step 1 of 2 (user-approved): the nine tables behind Users. The same
-- shape sits in ~1,943 policies on 583 tables and is the app-wide step 2.

-- profiles
alter policy profiles_admin_insert on public.profiles
  with check ((select has_permission('system_admin', 'create')));
alter policy profiles_read_own on public.profiles
  using ((id = (select auth.uid())) or (select has_permission('system_admin', 'view')));
alter policy profiles_update_own on public.profiles
  using ((id = (select auth.uid())) or (select has_permission('system_admin', 'edit')))
  with check ((id = (select auth.uid())) or (select has_permission('system_admin', 'edit')));

-- roles' grants
alter policy role_permissions_admin_all on public.role_permissions
  using ((select has_permission('system_admin', 'view')))
  with check ((select has_permission('system_admin', 'edit')));
alter policy rsp_read on public.role_screen_permissions
  using ((select has_permission('system_admin', 'view')));

-- who holds which role
alter policy user_roles_admin_all on public.user_roles
  using ((select has_permission('system_admin', 'view')) or (user_id = (select auth.uid())))
  with check ((select has_permission('system_admin', 'edit')));

-- per-person email access, units, extra screens and screen blocks
alter policy ua_read on public.user_access
  using ((select has_permission('system_admin', 'view')) or (user_email = (select my_access_email())));
alter policy ual_read on public.user_access_locations
  using ((select has_permission('system_admin', 'view')) or (user_email = (select my_access_email())));
alter policy up_read on public.user_permissions
  using ((select has_permission('system_admin', 'view')) or (user_email = (select my_access_email())));
alter policy usp_read on public.user_screen_permissions
  using ((select has_permission('system_admin', 'view')) or (user_email = (select my_access_email())));
alter policy usb_read on public.user_screen_blocks
  using ((select has_permission('system_admin', 'view')) or (user_email = (select my_access_email())));
