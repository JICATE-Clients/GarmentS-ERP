-- 0870 · PROCESS RATE APPROVAL GOES TO SUPER ADMIN (for the MD), LIKE KNITTING RATE
--
-- User 2026-11-18: Processing Delivery ▸ Delivery Now answered "Saved, but not issued: Could not send
-- the rates to the MD: The next step has no eligible approver". 0863 seeded `process_rate` by copying
-- Purchase Order — default's steps, which name the role "Managing Director" — and NOBODY holds that
-- role (memory: MD role empty → Super Admins handle it). `knitting_rate` had already been re-pointed
-- to "Super Admin (for the MD)", which is why knitting worked and dyeing did not.
--
-- The step becomes knitting_rate's, keeping 0867's screen stamp (Processing Delivery). Runs already
-- started keep their frozen snapshot. User approved the change 2026-11-18 ("do").

update public.approval_flows
   set steps = jsonb_build_array(jsonb_build_object(
         'step_type', 'final',
         'step_label', 'Super Admin (for the MD)',
         'step_order', 1,
         'approve_module', 'stores',
         'approver_role_key', 'Super Admin',
         'allow_self_approve', true,
         'approve_screen_key', '/process/processing-delivery'))
 where workflow_key = 'process_rate'
   and flow_name = 'Process Rate — default';

do $$
begin
  if exists (select 1 from public.approval_flows f, jsonb_array_elements(f.steps) e
              where f.workflow_key = 'process_rate'
                and e.value->>'approver_role_key' = 'Managing Director') then
    raise exception '0870: a process_rate step still routes to Managing Director';
  end if;
end $$;
