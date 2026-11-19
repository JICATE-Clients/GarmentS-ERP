-- 0912 — UNDO CANCEL for a Knitting Order (QA 2026-11-19 #5; user approved "implement an Undo Cancel /
--        Reopen action", 2026-11-19).
--
-- WHY. Close has Reopen (0856 knitting_order_reopen); Cancel had no way back. Cancel on an order that
-- had anything back REQUIRES the yarn to be returned first (0884 knitting_order_cancel), and every
-- receipt of a cancelled order is refused for edit / delete (knitting_receipt_reverse: "Knitting order
-- % is cancelled: its receipts can no longer be deleted"). So a Yarn Return posted to make a cancel
-- possible could never be corrected again.
--
-- WHAT IT RESTORES — the state Cancel left, read back, never guessed:
--   * NOTHING CAME BACK (no fabric receipt, no yarn return): Cancel undid its issued yarn DCs and
--     cancelled its drafts, so the yarn is already in the store. The order goes back to DRAFT. Issue
--     and Send Yarn run again in full — including the RE balance check, which a draft is not counted
--     against (knitPlacedKg: draft = 0 placed). Nothing is re-sent on its own.
--   * SOMETHING CAME BACK: Cancel left the DCs and receipts exactly as they were. The order goes back
--     to PARTIALLY_RECEIVED when any fabric receipt exists, else IN_PROCESS — the two states in which
--     knitting_receipt_reverse lets a receipt be corrected.
--
-- THE RE BALANCE. A cancelled order holds only the fabric it received; an open one holds its programme
-- less the yarn returned (knitPlacedKg, 0884 D1/D3). Undoing a cancel can therefore take RE balance
-- that another Knitting Order placed since. That balance is assembled in TypeScript (getKnitCandidates),
-- so the check is the server action's (undoCancelKnittingOrder), exactly as the KO save's own
-- knitBalanceProblem is — see the #3 decision in the QA notes. The DRAFT case needs no check.
--
-- The cancel's facts are cleared on the row (cancel_reason / cancelled_at / cancelled_by) so the
-- registers stop reading the order as cancelled; the audit log keeps both events and both reasons
-- (knitting_order.cancelled, knitting_order.uncancelled — the action writes the second).

create or replace function public.knitting_order_uncancel(p_order_id uuid, p_reason text)
 returns text
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  o record;
  v_reason text := nullif(upper(btrim(coalesce(p_reason, ''))), '');
  v_status text;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to undo a cancelled knitting order' using errcode = '42501';
  end if;
  select * into o from public.process_orders where id = p_order_id for update;
  if not found or o.process_type <> 'knitting' or not public.is_current_location(o.location_id) then
    raise exception 'Knitting order not found in your unit' using errcode = 'P0002';
  end if;
  if o.status <> 'cancelled' then
    raise exception 'Knitting order % is %, not cancelled — only a cancelled order can be brought back', coalesce(o.code, ''), o.status
      using errcode = 'P0001';
  end if;
  if v_reason is null then
    raise exception 'Say why the cancel is undone' using errcode = 'P0001';
  end if;

  v_status := case
    when exists (select 1 from public.knitting_receipts k where k.process_order_id = o.id and k.kind = 'fabric') then 'partially_received'
    when exists (select 1 from public.knitting_receipts k where k.process_order_id = o.id)
      or exists (select 1 from public.knitting_receipt_yarns y where y.process_order_id = o.id)
      or exists (select 1 from public.dc_line_items x
                   join public.process_order_lines pol on pol.id = x.process_order_line_id
                   join public.delivery_challans d on d.id = x.delivery_challan_id
                  where pol.process_order_id = o.id and d.status not in ('draft', 'cancelled')) then 'in_process'
    else 'draft'
  end;

  update public.process_orders
     set status = v_status,
         cancel_reason = null,
         cancelled_at = null,
         cancelled_by = null
   where id = o.id;
  return v_status;
end;
$function$;

revoke all on function public.knitting_order_uncancel(uuid, text) from public, anon;
grant execute on function public.knitting_order_uncancel(uuid, text) to authenticated;
