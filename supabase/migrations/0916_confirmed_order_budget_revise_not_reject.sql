-- 0916 — A CONFIRMED ORDER'S BUDGET IS REVISED, NEVER REJECTED (client directive 2026-11-20:
-- "For confirmed order budgets, there should be no Reject option. Once an order is confirmed, any
-- budget modification must strictly go through Revise rather than outright rejection.")
--
-- BEFORE: the approver's negative action on an order budget is the engine's `reject` (worded
-- "Request Rework"). On a budget whose order is confirmed — RE approved, now amending under an
-- open Order Revision — `approval_apply_terminal` then ran `order_amendment_revert`: the order,
-- both BOMs and the budget went back to V0 and the revision closed as REJECTED. An outright
-- rejection of the change, which is what the client has ruled out.
--
-- AFTER: for such a budget the same action is a REVISE. The budget returns to the merchandiser as
-- a DRAFT (the shape 0652's cancelled run already uses), carrying the approver's reason in
-- `decision_remark`, and the revision stays OPEN — nothing reverts. The merchandiser changes it
-- and sends it again; the next run decides it. The screens word it "Revise".
--
-- A FIRST budget (order not yet confirmed: re_status open) is unchanged — Request Rework still
-- rejects it to the merchandiser. Abandoning a revision (the merchandiser's own action) still
-- reverts, as before; that is not the approver's decision.
--
-- ENFORCED HERE, NOT ONLY ON SCREEN: My Approvals, Orders ▸ Approval and the phone all decide
-- through `approval_act`, so the trigger is the one place that holds for every door.
--
-- BUILT FROM THE LIVE BODY: the function is read with pg_get_functiondef and the new branch is
-- inserted before one exact anchor; the migration refuses to run if that anchor is not found
-- exactly once, so it can never be applied over a body it was not written against.

do $mig$
declare
  v_def text;
  v_anchor constant text := $a$        v_status := case new.status when 'completed' then 'approved' else 'rejected' end;$a$;
  v_branch constant text := $b$        -- 0916: A CONFIRMED ORDER'S BUDGET IS REVISED, NEVER REJECTED (client directive 2026-11-20).
        -- Its order is approved, or amending under an open revision: back to the merchandiser as a
        -- draft inside that revision, the approver's reason kept; nothing reverts to V0.
        if new.status = 'rejected' and exists (
            select 1
              from public.order_budget_orders o
              join public.garment_order_amendments g on g.id = o.garment_order_id
             where o.budget_id = new.subject_id
               and g.re_status in ('approved', 'amending')
        ) then
            update public.order_budgets b
               set status            = 'draft',
                   submitted_at      = null,
                   submitted_by      = null,
                   submitted_summary = null,
                   decided_at        = coalesce(new.completed_at, now()),
                   decided_by        = new.final_actor_id,
                   decision_remark   = v_remark,
                   updated_at        = now()
             where b.id = new.subject_id
               and b.status = 'submitted';

            get diagnostics v_rows = row_count;

            if v_rows = 0 then
                raise exception
                    'approval_apply_terminal: order_budget % is not awaiting a decision, so it could not be sent back to revise. Reload the budget — it may already have been decided another way.',
                    new.subject_id
                    using errcode = '55000';
            end if;

            return new;
        end if;

$b$;
  v_count int;
begin
  v_def := pg_get_functiondef('public.approval_apply_terminal'::regproc);
  v_count := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  if v_count <> 1 then
    raise exception '0916: the anchor was found % times in approval_apply_terminal (expected 1) — re-read the live body before applying', v_count;
  end if;
  if position('0916: A CONFIRMED ORDER' in v_def) > 0 then
    raise notice '0916: already applied';
    return;
  end if;
  execute replace(v_def, v_anchor, v_branch || v_anchor);
end
$mig$;
