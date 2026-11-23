-- 0927 · PROCESSING DELIVERY — EACH FABRIC LINE ITS OWN PROCESS STEPS (user 2026-11-20).
--
-- Screenshot 4282 and the follow-up: the Process Steps are not a section of their own but a COLUMN of the
-- fabric table — and, asked, "each line its own steps": the body fabric may go Dyeing → Compacting while the
-- collar on the same DC is Dyeing only. Still one DC, one vendor, received once.
--
-- WHERE A LINE'S STEPS LIVE. process_order_line_step_rates (0921) already holds one row per line per step —
-- sno, process, sub-process, Basic Rate. It gains loss_pct, and its rows ARE the line's route. The order's
-- process_order_chain_steps stays, written by the save as the UNION of the lines' steps in first-appearance
-- order: what the register, the analysis, process_line_sub and stock_stage_for read, unchanged.
--
-- process_line_steps(order, line): the line's own steps, else (a line saved before 0927) the order's chain.
-- Internal — called only inside the SECURITY DEFINER functions below.
--
-- PATCHED IN PLACE FROM THE LIVE BODIES (anchors must each match exactly once, or this migration refuses):
--   process_receipt_post      — the stage-weight check and the stored stages follow the LINE's steps.
--   processing_draft_replace  — writes each step's loss_pct.
--
-- Known limit: the stage a receipt stamps on stock (stock_stage_for) still reads the order's union — the last
-- step with an output stage. With lines on different routes that is the route with the latest such step.

alter table public.process_order_line_step_rates
  add column if not exists loss_pct numeric(5,2) not null default 0 check (loss_pct >= 0 and loss_pct < 100);
comment on column public.process_order_line_step_rates.loss_pct is
  'The step''s expected loss % on THIS line (0927) — a line''s rows are its own route.';

create or replace function public.process_line_steps(p_order_id uuid, p_line_id uuid)
returns table (sno integer, process_id uuid, sub_category_id uuid, loss_pct numeric)
language sql
stable
security definer
set search_path = ''
as $function$
  select r.sno, r.process_id, r.sub_category_id, r.loss_pct
    from public.process_order_line_step_rates r
   where r.line_id = p_line_id
  union all
  select cs.sno, cs.process_id, cs.sub_category_id, cs.loss_pct
    from public.process_order_chain_steps cs
   where cs.process_order_id = p_order_id
     and not exists (select 1 from public.process_order_line_step_rates r2 where r2.line_id = p_line_id)
  order by 1
$function$;
revoke all on function public.process_line_steps(uuid, uuid) from public, anon, authenticated;

do $patch$
declare
  v_def text;
  procedure_text text;
  n integer;
  pairs text[][] := array[
    array[
      E'  select count(*) into v_steps from public.process_order_chain_steps\n   where process_order_id = o.id and o.chain_type = ''multiple'';\n',
      E'  v_steps := 0;\n'],
    array[
      E'    select * into ol from public.process_order_lines where id = l.process_order_line_id;\n',
      E'    select * into ol from public.process_order_lines where id = l.process_order_line_id;\n    -- 0927: THIS line''s steps (its own route, else the order''s).\n    select count(*) into v_steps from public.process_line_steps(o.id, l.process_order_line_id) where o.chain_type = ''multiple'';\n'],
    array[
      E'          from public.process_order_chain_steps cs\n          join public.processes p on p.id = cs.process_id',
      E'          from public.process_line_steps(o.id, l.process_order_line_id) cs\n          join public.processes p on p.id = cs.process_id'],
    array[
      E'         where cs.process_order_id = o.id\n         order by cs.sno',
      E'         order by cs.sno'],
    array[
      E'        from public.process_order_chain_steps cs\n        join lateral (select e4.value from jsonb_array_elements(j->''stages'') e4 where (e4.value->>''sno'')::integer = cs.sno limit 1) x on true\n       where cs.process_order_id = o.id;',
      E'        from public.process_line_steps(o.id, l.process_order_line_id) cs\n        join lateral (select e4.value from jsonb_array_elements(j->''stages'') e4 where (e4.value->>''sno'')::integer = cs.sno limit 1) x on true;']
  ];
  i integer;
begin
  -- process_receipt_post
  v_def := pg_get_functiondef('public.process_receipt_post(uuid, jsonb, jsonb)'::regprocedure);
  for i in 1 .. array_length(pairs, 1) loop
    n := (length(v_def) - length(replace(v_def, pairs[i][1], ''))) / length(pairs[i][1]);
    if n <> 1 then
      raise exception '0927: process_receipt_post anchor % found % times — the live body moved; re-write against it', i, n;
    end if;
    v_def := replace(v_def, pairs[i][1], pairs[i][2]);
  end loop;
  execute v_def;

  -- processing_draft_replace — step rows carry the line's loss %.
  v_def := pg_get_functiondef('public.processing_draft_replace(uuid, jsonb, jsonb, jsonb)'::regprocedure);
  procedure_text := E'insert into public.process_order_line_step_rates (line_id, sno, process_id, sub_category_id, basic_rate, rate_auto)\n        values (v_line, (sr->>''sno'')::integer, (sr->>''process_id'')::uuid, nullif(sr->>''sub_category_id'', '''')::uuid,\n                round(coalesce(nullif(sr->>''basic_rate'', '''')::numeric, 0), 3), coalesce((sr->>''rate_auto'')::boolean, true));';
  n := (length(v_def) - length(replace(v_def, procedure_text, ''))) / length(procedure_text);
  if n <> 1 then
    raise exception '0927: processing_draft_replace anchor found % times — the live body moved', n;
  end if;
  v_def := replace(v_def, procedure_text,
    E'insert into public.process_order_line_step_rates (line_id, sno, process_id, sub_category_id, basic_rate, rate_auto, loss_pct)\n        values (v_line, (sr->>''sno'')::integer, (sr->>''process_id'')::uuid, nullif(sr->>''sub_category_id'', '''')::uuid,\n                round(coalesce(nullif(sr->>''basic_rate'', '''')::numeric, 0), 3), coalesce((sr->>''rate_auto'')::boolean, true),\n                coalesce(nullif(sr->>''loss_pct'', '''')::numeric, 0));');
  execute v_def;
end;
$patch$;

-- CREATE OR REPLACE keeps each function's ACL; restated so the catalog check has nothing to find.
revoke all on function public.process_receipt_post(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.process_receipt_post(uuid, jsonb, jsonb) to authenticated;
revoke all on function public.processing_draft_replace(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.processing_draft_replace(uuid, jsonb, jsonb, jsonb) to authenticated;
