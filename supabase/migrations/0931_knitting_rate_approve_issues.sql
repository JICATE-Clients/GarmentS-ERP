-- 0931 · KNITTING RATE APPROVAL IS ONE STEP — THE MD'S APPROVE ISSUES THE ORDER (client 2026-11-21).
--
-- "Fix the double approval": an over-budget Knitting Order was decided TWICE. The operator pressed
-- Issue → the rate went to the MD (0845) and the order stayed a draft → the MD approved in My
-- Approvals → the operator had to come back and press Issue AGAIN before anything could be sent.
-- The client's rule: the MD approves once ("Approve Rate & Issue KO") and that one click both
-- authorises the rate AND releases the order, in one database transaction.
--
-- knitting_rate_apply_decision (0845 — never redefined since; checked 2026-11-21) now, on
-- 'completed', sets rate_approval = 'approved' AND moves the order out of draft in the SAME update:
--   * by-vendor (every yarn the knitter's own) → 'in_process', exactly as issueKnittingOrder does;
--   * otherwise → 'issued' (yarn is then sent from the order with Send Yarn, as after any Issue).
-- knitting_rate_gate (trg_proc_k_rate_gate) passes the status change because the same row update
-- carries rate_approval = 'approved' — the gate reads NEW.
--
-- Only a DRAFT is issued. An order cancelled while it waited stays cancelled (the update matches
-- status = 'draft' only); its rate is still recorded as approved. Reject and cancel are unchanged:
-- Reject → 'rejected', the operator edits the rate and presses Issue (a new request).
--
-- WHAT THE AUTOMATIC ISSUE DOES NOT RE-ASK. issueKnittingOrder's app-side checks — the reopened-budget
-- refusal and the RE balance (0847) — ran when the operator pressed Issue, the moment the request
-- was raised. They are not re-run at the MD's click: the trigger engine has no route back into the
-- app, and re-asking would bring back the second step this removes.

create or replace function public.knitting_rate_apply_decision(p_id uuid, p_run_status text, p_actor uuid, p_remark text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_run_status = 'completed' then
    -- 0931: approve = issue. One update, so the rate gate sees rate_approval = 'approved'.
    update public.process_orders
       set rate_approval = 'approved',
           rate_approval_note = p_remark,
           status = case when status = 'draft' then (case when is_by_vendor then 'in_process' else 'issued' end) else status end
     where id = p_id and process_type = 'knitting' and rate_approval = 'pending';
  elsif p_run_status = 'rejected' then
    update public.process_orders set rate_approval = 'rejected', rate_approval_note = p_remark
     where id = p_id and process_type = 'knitting' and rate_approval = 'pending';
  elsif p_run_status = 'cancelled' then
    update public.process_orders set rate_approval = null, rate_approval_note = p_remark
     where id = p_id and process_type = 'knitting' and rate_approval = 'pending';
  end if;
end;
$$;
revoke all on function public.knitting_rate_apply_decision(uuid, text, uuid, text) from public, anon, authenticated;
