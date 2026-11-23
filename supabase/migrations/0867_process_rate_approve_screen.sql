-- 0867 · THE PROCESS RATE APPROVAL'S SCREEN (found by `check:approve-screens`, 2026-11-17).
--
-- 0863 seeded the `process_rate` flow ("Process Rate — default") by copying Purchase Order — default's
-- steps, and those steps carry 0854's stamp for a PO: approve_module 'materials_purchase',
-- approve_screen_key '/purchase/orders'. So an over-budget dyeing / finishing delivery would have gone to
-- whoever holds Approve on Purchase Orders — not on Processing Delivery, the screen the request belongs to
-- (`WORKFLOWS.process_rate.href` → Process ▸ Processing ▸ Processing Delivery, via SCREEN_ALIASES).
-- Re-stamp every step of the flow. Runs already started keep their frozen snapshot (0854's rule).
-- 0854's VALUES list gains the same row so `check:approve-screens` reads one answer.

update public.approval_flows f
   set steps = (
     select jsonb_agg(
              e.value || jsonb_build_object('approve_module', 'stores',
                                            'approve_screen_key', '/process/processing-delivery')
              order by e.ordinality)
       from jsonb_array_elements(f.steps) with ordinality e
   )
 where f.workflow_key = 'process_rate'
   and jsonb_typeof(f.steps) = 'array'
   and jsonb_array_length(f.steps) > 0;

do $$
begin
  if exists (select 1 from public.approval_flows f, jsonb_array_elements(f.steps) e
              where f.workflow_key = 'process_rate'
                and coalesce(e.value->>'approve_screen_key', '') <> '/process/processing-delivery') then
    raise exception '0867: a process_rate step still names another Approve screen';
  end if;
end $$;
