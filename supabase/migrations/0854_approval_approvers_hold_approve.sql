-- ===========================================================================
-- 0854 — an approver must HOLD APPROVE on the approval's screen.
--
-- Users & Access is the one place that decides who approves (user 2026-11-16:
-- "user role access will give based on roles — if that role has access for
-- approving they can, that's all"). Until now two places decided, and they
-- disagreed:
--
--   * the person's Access editor ticks Approve per screen (0658 grants, 0840
--     per-person blocks);
--   * `approval_step_approvers` (0501) routed a step to every holder of its
--     role in `user_roles`, plus any named user — and read neither of those.
--
-- So someone on role ALL with Purchase Order's Approve unticked still got every
-- PO in My Approvals. The screen said no; the inbox said yes.
--
-- ## THE RULE
--
-- A role holder or a named user gets the step only if they hold Approve on the
-- workflow's screen — the same answer `hasPermission` gives the app (role
-- grants, the person's own grants, minus their blocks). Named users included
-- (user decision 2026-11-16: "tick required"). RESOLVER results (reporting
-- manager, HR heads) are NOT narrowed: your manager approves your leave because
-- they are your manager, whatever their ticks say.
--
-- Because every reader goes through `approval_step_approvers` — the queue
-- (`approval_my_queue`), `approval_can_act`, the open-runs list (0783), the SLA
-- sweep's "nobody to escalate to" guard (0601) — one change moves all of them.
--
-- ## WHERE THE SCREEN COMES FROM
--
-- The function sees one STEP, not its workflow, and a run freezes its steps
-- (`steps_snapshot`). So each step carries `approve_module` +
-- `approve_screen_key`, stamped by `saveFlow` (lib/approvals/approve-screen.ts,
-- derived from the workflow's own href) and back-filled below for the flows
-- that exist. A step with no screen (a run started before 0854) answers exactly
-- as before — in-flight approvals are never re-routed under anyone's feet.
-- `npm run check:approve-screens` fails when the registry and this list differ.
--
-- ## CHECKED BEFORE WRITING (read-only audit, 2026-11-16)
--
-- 26 active flows. Under this rule NO person loses a step they get today. Nine
-- flows route to role "Managing Director", which nobody holds, so they reach no
-- queue today either; the user's decision is that Super Admins handle those
-- from "All open" for now. Recorded, not changed here.
-- ===========================================================================


-- ─── 1. "May this user do ACTION on SCREEN?" for ANY user ──────────────────
-- The SQL twin of `hasPermission(user, module, action, screen)` (lib/auth/
-- types.ts). Built from the same rows `my_permissions()` and
-- `my_screen_permissions()` (0658 · 0840) return for the signed-in user —
-- copied, parameterised by uid, never re-derived:
--   super admin → yes; no module grant → no; blocked on this screen → no;
--   some role/grant gives the action module-wide → yes; else the screen grant.
create or replace function public.user_can_on_screen(
  p_user uuid, p_module text, p_action text, p_screen text
) returns boolean
language sql stable security definer set search_path = '' as $$
  with me as (
    select lower(btrim(p.email)) as email
      from public.profiles p where p.id = p_user and p.is_active
  ),
  acc as (  -- the person's own grants count only while their access is active
    select ua.user_email from public.user_access ua, me
     where ua.is_active and ua.user_email = me.email
  ),
  roles_of as (
    select distinct ur.role_id from public.user_roles ur where ur.user_id = p_user
  ),
  role_mod as (     -- role grants this (module, action)
    select r.role_id from roles_of r
      join public.role_permissions rp on rp.role_id = r.role_id
      join public.permissions pm on pm.id = rp.permission_id
     where pm.module = p_module and pm.action = p_action
  ),
  user_mod as (     -- the person's own grant of this (module, action)
    select acc.user_email from acc
      join public.user_permissions up on up.user_email = acc.user_email
     where up.module = p_module and up.action = p_action
  )
  select coalesce(public.is_super_admin(p_user), false)
      or (
        -- the module grant is the ceiling
        (exists (select 1 from role_mod) or exists (select 1 from user_mod))
        -- 0840: blocked for this person on this screen
        and not exists (
          select 1 from public.user_screen_blocks b, me
           where b.user_email = me.email and b.screen_key = p_screen and b.action = p_action
        )
        and (
          -- module-wide: a granting role / grant with no screen rows for the module
          exists (
            select 1 from role_mod rm
             where not exists (select 1 from public.role_screen_permissions s
                                where s.role_id = rm.role_id and s.module = p_module)
          )
          or exists (
            select 1 from user_mod um
             where not exists (select 1 from public.user_screen_permissions s
                                where s.user_email = um.user_email and s.module = p_module)
          )
          -- else only the screen grant answers
          or exists (
            select 1 from roles_of r
              join public.role_screen_permissions s on s.role_id = r.role_id
             where s.screen_key = p_screen and s.action = p_action
          )
          or exists (
            select 1 from acc
              join public.user_screen_permissions s on s.user_email = acc.user_email
             where s.screen_key = p_screen and s.action = p_action
          )
        )
      );
$$;

comment on function public.user_can_on_screen(uuid, text, text, text) is
  'May this user do ACTION on SCREEN? SQL twin of hasPermission (lib/auth/types.ts) '
  'for ANY user: role + own grants (0658), minus per-person blocks (0840). Engine '
  'internal (0854) — read by approval_step_approvers.';

revoke all on function public.user_can_on_screen(uuid, text, text, text) from public, anon;


-- ─── 2. approval_step_approvers: role holders and named users must hold Approve ─
-- 0501's body, unchanged except the last WHERE line and the `dynamic` exemption.
CREATE OR REPLACE FUNCTION public.approval_step_approvers(
    p_step      jsonb,
    p_requester uuid,
    p_scope     jsonb DEFAULT '{}'::jsonb,
    p_context   jsonb DEFAULT '{}'::jsonb
)
RETURNS SETOF uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_allow_self bool := COALESCE((p_step->>'allow_self_approve')::bool, false);
    -- 0854: the screen whose Approve decides. NULL (a step saved before 0854,
    -- frozen in an in-flight run) = no narrowing, the old answer.
    v_module text := NULLIF(p_step->>'approve_module', '');
    v_screen text := NULLIF(p_step->>'approve_screen_key', '');
BEGIN
    IF p_step IS NULL THEN
        RETURN;
    END IF;

    RETURN QUERY
    WITH named AS (
        SELECT (e.value #>> '{}')::uuid AS user_id
        FROM jsonb_array_elements(COALESCE(p_step->'approver_user_ids', '[]'::jsonb)) e
    ),
    -- NOTE: a WHERE clause here would NOT prevent these calls — a set-returning
    -- function in FROM is evaluated before the filter. Both shim functions
    -- therefore return empty on a NULL/'' key, and that guard is load-bearing:
    -- without it, approval_rbac_resolve_dynamic would raise on every ordinary
    -- role-routed step.
    by_role AS (
        SELECT u AS user_id
        FROM public.approval_rbac_users_with_role(
                 NULLIF(p_step->>'approver_role_key', ''), p_scope) u
    ),
    dynamic AS (
        SELECT u AS user_id
        FROM public.approval_rbac_resolve_dynamic(
                 NULLIF(p_step->>'approver_resolver', ''), p_requester, p_context) u
    ),
    -- 0854: role holders and named users keep the step only while they hold
    -- Approve on the workflow's screen. Resolver results are not narrowed.
    combined AS (
        SELECT user_id FROM named
         WHERE v_screen IS NULL
            OR public.user_can_on_screen(user_id, v_module, 'approve', v_screen)
        UNION
        SELECT user_id FROM by_role
         WHERE v_screen IS NULL
            OR public.user_can_on_screen(user_id, v_module, 'approve', v_screen)
        UNION
        SELECT user_id FROM dynamic
    )
    SELECT c.user_id
    FROM combined c
    WHERE c.user_id IS NOT NULL
      AND (v_allow_self OR c.user_id <> p_requester);
END $$;

COMMENT ON FUNCTION public.approval_step_approvers(jsonb, uuid, jsonb, jsonb) IS
  'Engine internal. Resolves one step to eligible users. Since 0854 role holders '
  'and named users must hold Approve on the step''s approve_screen_key '
  '(user_can_on_screen); resolver results are not narrowed. Not granted to '
  'authenticated — callers reach it through approval_can_act / approval_my_queue.';

-- Grants as 0501 + 0546 left them (CREATE OR REPLACE keeps the ACL; restated so
-- a reader of this file sees the whole state).
revoke all on function public.approval_step_approvers(jsonb, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.approval_step_approvers(jsonb, uuid, jsonb, jsonb) to authenticated;


-- ─── 3. Back-fill: every stored flow step names its Approve screen ─────────
-- Generated by `npx tsx scripts/check-approve-screens.mts --sql` from
-- lib/approvals/approve-screen.ts; the check fails if the two ever differ.
-- Flows only — a run's steps_snapshot is frozen on purpose and is left alone.
with screens(workflow_key, module, screen_key) as (
  values
    ('cd_case_decision', 'hr_payroll', '/hr/conduct/cases'),
    ('hr_fine', 'hr_payroll', '/hr/fines'),
    ('iwo_budget', 'orders', '/orders/internal-work-orders'),
    ('knitting_close', 'stores', '/process/knitting-hub'),
    ('knitting_rate', 'stores', '/process/knitting-hub'),
    ('lc_settlement', 'hr_payroll', '/hr/team/settlements'),
    ('lc_termination', 'hr_payroll', '/hr/team/exits'),
    ('order_amendment', 'orders', '/orders/approve-amendments'),
    ('order_budget', 'orders', '/orders/budget-approval'),
    ('pf_promotion', 'hr_payroll', '/hr/performance/promotions'),
    ('pf_review', 'hr_payroll', '/hr/performance/appraisals'),
    ('po_cancellation', 'materials_purchase', '/purchase/po-cancellations'),
    -- process_rate (0863) joined later; stamped live by 0867 — listed here so check:approve-screens reads one answer.
    ('process_rate', 'stores', '/process/processing-delivery'),
    ('po_rate_amendment', 'materials_purchase', '/purchase/rate-amendments'),
    ('purchase_indent', 'materials_purchase', '/purchase/indents/approval'),
    ('purchase_order', 'materials_purchase', '/purchase/orders'),
    ('rc_hire', 'hr_payroll', '/hr/recruitment/candidates'),
    ('sample_accessories_plan', 'sales', '/sales/plan-approval'),
    ('sample_costing', 'sales', '/sales/sample-costing'),
    ('sample_fabric_plan', 'sales', '/sales/plan-approval'),
    ('sample_pd_request', 'sales', '/sales/pd-acknowledge'),
    ('sample_revision', 'sales', '/sales/sample-revision'),
    ('timeoff_comp_off', 'hr_payroll', '/hr/time-off/approvals'),
    ('timeoff_encashment', 'hr_payroll', '/hr/time-off/encashment'),
    ('timeoff_request', 'hr_payroll', '/hr/time-off/approvals')
)
update public.approval_flows f
   set steps = (
     select jsonb_agg(
              e.value || jsonb_build_object('approve_module', s.module,
                                            'approve_screen_key', s.screen_key)
              order by e.ordinality)
       from jsonb_array_elements(f.steps) with ordinality e
   )
  from screens s
 where s.workflow_key = f.workflow_key
   and jsonb_typeof(f.steps) = 'array'
   and jsonb_array_length(f.steps) > 0;


-- ─── 4. Assertions — from the catalog, never from "it ran" ─────────────────
do $assert$
declare
  v_missing int;
begin
  -- every stored step of a known workflow now names its screen
  select count(*) into v_missing
    from public.approval_flows f, jsonb_array_elements(f.steps) e
   where f.workflow_key in ('cd_case_decision','hr_fine','iwo_budget','knitting_close',
           'knitting_rate','lc_settlement','lc_termination','order_amendment','order_budget',
           'pf_promotion','pf_review','po_cancellation','po_rate_amendment','purchase_indent',
           'purchase_order','rc_hire','sample_accessories_plan','sample_costing',
           'sample_fabric_plan','sample_pd_request','sample_revision','timeoff_comp_off',
           'timeoff_encashment','timeoff_request')
     and coalesce(e.value->>'approve_screen_key', '') = '';
  if v_missing > 0 then
    raise exception '0854: % flow step(s) still carry no approve_screen_key', v_missing;
  end if;

  -- a super admin always may (the engine's break-glass relies on it)
  if exists (select 1 from public.profiles where is_super_admin and is_active)
     and not (select bool_and(public.user_can_on_screen(id, 'materials_purchase', 'approve', '/purchase/orders'))
                from public.profiles where is_super_admin and is_active) then
    raise exception '0854: user_can_on_screen refuses a super admin';
  end if;

  -- AGENTS.md "Function grants": nothing in public is anon-callable
  if has_function_privilege('anon', 'public.user_can_on_screen(uuid, text, text, text)', 'execute') then
    raise exception '0854: user_can_on_screen is anon-callable';
  end if;
  if has_function_privilege('anon', 'public.approval_step_approvers(jsonb, uuid, jsonb, jsonb)', 'execute') then
    raise exception '0854: approval_step_approvers became anon-callable';
  end if;
end $assert$;
