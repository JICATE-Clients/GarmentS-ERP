-- 0858 · KNITTING OVER-BUDGET — THE APPROVER'S FIGURES (spec "Rate Confirmation & Over-Budget
-- Approval System", Phase 1, user 2026-11-17; plan doc/process/rate-confirmation-plan.md Part B).
--
-- The MD saw only "KO/26-27/0004, raised by …" for a `knitting_rate` request: no rate, no money.
-- `knitting_rate_approval_summary(order)` hands the approval sheet everything it draws, in one
-- call: the KO header and, per fabric line, its description and category, its RE, Program Qty
-- (kg), basic rate, the order's GST %, the NET rate (basic × (1 + GST), 0857) and the RE's
-- approved budget Knitting rate (null = no approved budget — the sheet says "No Budget").
-- Variance and margin are arithmetic on these and are done in the app, beside the budget figures
-- they are set against.
--
-- WHO MAY READ IT. `knitting_rate_lines` filters on the caller's CURRENT unit, so an MD working in
-- another unit got an empty list. This reader answers:
--   * whoever may act on the KO's open `knitting_rate` run (approval_can_act — the assigned
--     approver, or a super admin's override), or who raised it;
--   * anyone who can see the KO itself (stores:view in its unit) — the editor's own banner.
-- Anyone else gets NULL. SECURITY DEFINER, so it reads past RLS only for those callers.
--
-- Units: every quantity is the KO's kg (Program Qty); rolls and bags never enter it.

create or replace function public.knitting_rate_approval_summary(p_order_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  o     record;
  v_ok  boolean;
  v_out jsonb;
begin
  select po.id, po.code, po.location_id, po.status, po.rate_approval, po.rate_approval_note, po.gst_rate_pct,
         mv.name as vendor_name
    into o
    from public.process_orders po
    left join public.master_vendors mv on mv.id = po.vendor_id
   where po.id = p_order_id and po.process_type = 'knitting';
  if o.id is null then
    return null;
  end if;

  v_ok := (public.has_permission('stores', 'view') and public.is_current_location(o.location_id))
       or exists (
            select 1 from public.approval_runs r
             where r.workflow_key = 'knitting_rate' and r.subject_id = o.id
               and (r.requested_by = auth.uid()
                    or (r.status = 'in_progress' and coalesce((public.approval_can_act(r.id, auth.uid())->>'can_act')::boolean, false))));
  if not v_ok then
    return null;
  end if;

  select jsonb_build_object(
    'order_id', o.id,
    'code', o.code,
    'vendor_name', o.vendor_name,
    'status', o.status,
    'rate_approval', o.rate_approval,
    'rate_approval_note', o.rate_approval_note,
    'gst_rate_pct', coalesce(o.gst_rate_pct, 0),
    'lines', coalesce(jsonb_agg(jsonb_build_object(
        'knit_fabric_id', f.id,
        'fabric_name', i.name,
        'category_name', c.name,
        'gsm', coalesce(f.knit_gsm, f.gsm),
        'sales_order_id', so.id,
        're_no', so.order_number,
        'programmed_kg', f.programmed_kg,
        'basic_rate', coalesce(f.rate_per_kg, 0),
        'net_rate', round(coalesce(f.rate_per_kg, 0) * (1 + coalesce(o.gst_rate_pct, 0) / 100), 4),
        'budget_rate', public.knitting_budget_rate(so.id, f.fabric_item_id)
      ) order by f.sno), '[]'::jsonb))
    into v_out
    from public.process_order_knit_fabrics f
    left join public.process_orders po on po.id = f.process_order_id
    left join public.sales_orders so on so.id = coalesce(f.sales_order_id, po.sales_order_id)
    left join public.items i on i.id = f.fabric_item_id
    left join public.categories c on c.id = i.category_id
   where f.process_order_id = o.id;
  return v_out;
end;
$function$;

revoke all on function public.knitting_rate_approval_summary(uuid) from public, anon;
grant execute on function public.knitting_rate_approval_summary(uuid) to authenticated;
comment on function public.knitting_rate_approval_summary(uuid) is
  'Knitting over-budget approval sheet (0858): KO header + per fabric line RE, Program Qty kg, basic, GST, net and approved budget rate. Readable by the run''s approver / requester, or by who can see the KO in its unit.';
