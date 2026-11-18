-- 0857 · KNITTING ORDER — BY VENDOR PER YARN, BASIC + GST = NET RATE, NET RATE vs BUDGET
-- (user 2026-11-17, spec pasted with screenshot 4220; decisions asked the same day:
--  GST % stays on the HEADER and is shown on each line; the budget is compared with the Net Rate
--  INCLUDING GST; the Order Type pill offers RE only — a screen change, nothing here).
--
-- 1. BY VENDOR MOVES FROM THE HEADER TO EACH YARN LINE. In a blend (95 % Cotton + 5 % Lycra) the
--    cotton goes from our store and the Lycra comes from the knitter's own stock. So the flag is
--    `process_order_knit_yarns.by_vendor`:
--      * such a line has no DC: its DC Cap (process_order_lines.sent_qty) is 0, the screen offers
--        no Send Qty, and a line that already has yarn sent cannot be switched to By Vendor;
--      * the fabric receipt draws NOTHING for it (`knitting_receipt_post` skips the line) — the full
--        fabric weight is still received, and only our yarns are drawn by their blend %;
--      * `process_orders.is_by_vendor` is no longer typed: it is DERIVED — true when every yarn on
--        the order is By Vendor — and still decides Issue → In Knitting (nothing of ours to send).
--      0845's header-only shape (an order with no yarn lines) still reads correctly: no line is
--      "ours", so the order is By Vendor. No such order exists today (all KOs deleted 2026-11-17).
--
-- 2. NET RATE = BASIC RATE × (1 + GST % / 100). `rate_per_kg` is the BASIC rate (it always was —
--    0845's comment: "Net Rate is before GST"); GST % is the header's `gst_rate_pct`. The Net Rate
--    is computed, never stored, so the two can never disagree.
--
-- 3. THE BUDGET CHECK READS THE NET RATE. `knitting_rate_lines.over_budget` compares
--    basic × (1 + GST) with the RE's approved Knitting rate — the trigger `knitting_rate_gate`, the
--    MD request and the screen all read it, so they move together. It gains a `net_rate` column
--    (a return-type change: dropped and re-created; `knitting_rate_needs_approval` is plain SQL and
--    resolves it by name at call time). On an issued order a RAISED GST now counts as a raised
--    rate, exactly like a raised basic rate (0849's refusal).
--
-- 4. THE KNITTER'S BILL CARRIES THE GST. The draft payable was fabric kg × rate with tax 0; it is
--    now amount = kg × basic, tax = amount × GST %, total = both.
--
-- knitting_order_save, knitting_order_save_issued and knitting_receipt_post are PATCHED IN PLACE
-- from their live bodies (0845's idiom): every anchor must be found exactly once, or nothing runs.

-- ---------------------------------------------------------------------------
-- 1. The column
-- ---------------------------------------------------------------------------
alter table public.process_order_knit_yarns
  add column if not exists by_vendor boolean not null default false;
comment on column public.process_order_knit_yarns.by_vendor is
  'Knitting Order yarn line: true = the knitter supplies this yarn from their own stock — no DC, nothing drawn on receipt (0857).';

-- The derived header flag, one definition for both saves.
create or replace function public.knitting_order_all_by_vendor(p_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
    select 1 from public.process_order_knit_yarns ky
      join public.process_order_knit_fabrics kf on kf.id = ky.knit_fabric_id
     where kf.process_order_id = p_order_id and not ky.by_vendor)
$$;
revoke all on function public.knitting_order_all_by_vendor(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. knitting_order_save (draft) — live body, patched
-- ---------------------------------------------------------------------------
do $$
declare
  v_def text := pg_get_functiondef('public.knitting_order_save(uuid,jsonb)'::regprocedure);
  r record;
begin
  if position('by_vendor = coalesce' in v_def) > 0 then
    return; -- already applied
  end if;
  for r in
    select * from (values
      -- a By Vendor line has no DC: its cap is 0
      (E'      v_cap   := coalesce(round(nullif(y->>''dc_cap_kg'', '''')::numeric, 3), v_cap);\n',
       E'      v_cap   := coalesce(round(nullif(y->>''dc_cap_kg'', '''')::numeric, 3), v_cap);\n      if coalesce((y->>''by_vendor'')::boolean, false) then\n        v_cap := 0;\n      end if;\n'),
      -- the flag is stored with the line
      (E'  update public.process_order_knit_yarns set dc_cap_override_kg = round(nullif(y->>''dc_cap_kg'', '''')::numeric, 3)\n       where process_order_line_id = v_line;',
       E'  update public.process_order_knit_yarns set dc_cap_override_kg = case when coalesce((y->>''by_vendor'')::boolean, false) then null else round(nullif(y->>''dc_cap_kg'', '''')::numeric, 3) end,\n             by_vendor = coalesce((y->>''by_vendor'')::boolean, false)\n       where process_order_line_id = v_line;'),
      -- the header flag is derived from the lines
      (E'         is_by_vendor = v_own,\n         rate_approval = null,',
       E'         is_by_vendor = v_own or public.knitting_order_all_by_vendor(v_id),\n         rate_approval = null,')
    ) t(old_s, new_s)
  loop
    if (length(v_def) - length(replace(v_def, r.old_s, ''))) / length(r.old_s) <> 1 then
      raise exception '0857: knitting_order_save — anchor found % times, expected once: %',
        (length(v_def) - length(replace(v_def, r.old_s, ''))) / length(r.old_s), r.old_s;
    end if;
    v_def := replace(v_def, r.old_s, r.new_s);
  end loop;
  execute v_def;
end $$;

-- ---------------------------------------------------------------------------
-- 3. knitting_order_save_issued — live body, patched
-- ---------------------------------------------------------------------------
do $$
declare
  v_def text := pg_get_functiondef('public.knitting_order_save_issued(uuid,jsonb)'::regprocedure);
  r record;
begin
  if position('by_vendor = coalesce' in v_def) > 0 then
    return; -- already applied
  end if;
  for r in
    select * from (values
      (E'      v_cap   := coalesce(round(nullif(y->>''dc_cap_kg'', '''')::numeric, 3), v_cap);\n',
       E'      v_cap   := coalesce(round(nullif(y->>''dc_cap_kg'', '''')::numeric, 3), v_cap);\n      if coalesce((y->>''by_vendor'')::boolean, false) then\n        v_cap := 0;\n      end if;\n'),
      -- yarn already sent from our store cannot become the knitter's own
      (E'        if v_cap < v_sent - 0.0005 then',
       E'        if coalesce((y->>''by_vendor'')::boolean, false) and v_sent > 0.0005 then\n          raise exception ''% (%): % kg has already gone from our store — it cannot become By Vendor'',\n            v_name, v_fname, round(v_sent, 3) using errcode = ''P0001'';\n        end if;\n        if v_cap < v_sent - 0.0005 then'),
      -- the flag, on both the updated and the inserted line
      (E'        returning id into v_yid;\n      end if;\n      v_keep_yarn := v_keep_yarn || v_yid;',
       E'        returning id into v_yid;\n      end if;\n      update public.process_order_knit_yarns\n         set by_vendor = coalesce((y->>''by_vendor'')::boolean, false),\n             dc_cap_override_kg = case when coalesce((y->>''by_vendor'')::boolean, false) then null else dc_cap_override_kg end\n       where id = v_yid;\n      v_keep_yarn := v_keep_yarn || v_yid;'),
      -- a raised GST raises the Net Rate: the same question as a raised basic rate, asked with the new GST
      (E'  if v_rate_up and public.knitting_rate_needs_approval(p_id) then',
       E'  if nullif(p->>''gst_rate_pct'', '''')::numeric > coalesce(o.gst_rate_pct, 0) + 0.00001 then\n    v_rate_up := true;\n  end if;\n  update public.process_orders set gst_rate_pct = nullif(p->>''gst_rate_pct'', '''')::numeric where id = p_id;\n  if v_rate_up and public.knitting_rate_needs_approval(p_id) then'),
      (E'         is_by_vendor = v_own\n   where id = p_id;',
       E'         is_by_vendor = v_own or public.knitting_order_all_by_vendor(p_id)\n   where id = p_id;')
    ) t(old_s, new_s)
  loop
    if (length(v_def) - length(replace(v_def, r.old_s, ''))) / length(r.old_s) <> 1 then
      raise exception '0857: knitting_order_save_issued — anchor found % times, expected once: %',
        (length(v_def) - length(replace(v_def, r.old_s, ''))) / length(r.old_s), r.old_s;
    end if;
    v_def := replace(v_def, r.old_s, r.new_s);
  end loop;
  execute v_def;
end $$;

-- ---------------------------------------------------------------------------
-- 4. knitting_receipt_post — a By Vendor yarn is not drawn; the bill carries GST
-- ---------------------------------------------------------------------------
do $$
declare
  v_def text := pg_get_functiondef('public.knitting_receipt_post(uuid,jsonb,jsonb,jsonb)'::regprocedure);
  r record;
begin
  if position('continue when ky.by_vendor' in v_def) > 0 then
    return; -- already applied
  end if;
  for r in
    select * from (values
      (E'      v_need := round(v_net * ky.blend_pct / 100, 3);\n      continue when v_need <= 0;',
       E'      -- 0857: the knitter''s own yarn was never ours to draw.\n      continue when ky.by_vendor;\n      v_need := round(v_net * ky.blend_pct / 100, 3);\n      continue when v_need <= 0;'),
      (E'coalesce(o.currency_code, ''INR''), round(v_bill, 2), 0, round(v_bill, 2), ''matched''',
       E'coalesce(o.currency_code, ''INR''), round(v_bill, 2), round(v_bill * coalesce(o.gst_rate_pct, 0) / 100, 2),\n       round(v_bill, 2) + round(v_bill * coalesce(o.gst_rate_pct, 0) / 100, 2), ''matched''')
    ) t(old_s, new_s)
  loop
    if (length(v_def) - length(replace(v_def, r.old_s, ''))) / length(r.old_s) <> 1 then
      raise exception '0857: knitting_receipt_post — anchor found % times, expected once: %',
        (length(v_def) - length(replace(v_def, r.old_s, ''))) / length(r.old_s), r.old_s;
    end if;
    v_def := replace(v_def, r.old_s, r.new_s);
  end loop;
  execute v_def;
end $$;

-- ---------------------------------------------------------------------------
-- 5. knitting_rate_lines — the Net Rate (with GST) against the budget
-- ---------------------------------------------------------------------------
drop function if exists public.knitting_rate_lines(uuid);
create function public.knitting_rate_lines(p_order_id uuid)
returns table(knit_fabric_id uuid, fabric_name text, rate_per_kg numeric, budget_rate numeric, over_budget boolean, net_rate numeric)
language sql
stable
security definer
set search_path = ''
as $function$
  select f.id, i.name, f.rate_per_kg, br.rate,
         (br.rate is null or nr.net > br.rate + 0.00001),
         nr.net
    from public.process_order_knit_fabrics f
    join public.process_orders po on po.id = f.process_order_id
    left join public.items i on i.id = f.fabric_item_id
    cross join lateral (select public.knitting_budget_rate(coalesce(f.sales_order_id, po.sales_order_id), f.fabric_item_id) as rate) br
    cross join lateral (select round(coalesce(f.rate_per_kg, 0) * (1 + coalesce(po.gst_rate_pct, 0) / 100), 4) as net) nr
   where f.process_order_id = p_order_id
     and public.is_current_location(po.location_id)
   order by f.sno
$function$;
revoke all on function public.knitting_rate_lines(uuid) from public, anon;
grant execute on function public.knitting_rate_lines(uuid) to authenticated;
comment on function public.knitting_rate_lines(uuid) is
  'Knitting Order lines vs budget (0845, 0857): rate_per_kg is the BASIC rate; net_rate = basic × (1 + header GST %); over_budget compares net_rate with the RE''s approved Knitting rate.';
