-- 0921 · PROCESSING — A BASIC RATE PER CHAIN STEP (doc/process/processing-multi-stage-plan.md, D1, user 2026-11-20).
--
-- A Multiple Process delivery (process_orders.chain_type = 'multiple', steps in process_order_chain_steps,
-- 0864) used to carry ONE Basic Rate per line. The client's grid prices each step: Dyeing 85 + Stenter 12 +
-- Compacting 8 = 105 a kg. So a chain line now carries one row per step here, and the line's own `rate`
-- is DERIVED: rate = Σ step basic_rate, amount = sent_qty × rate, and the order's total_amount follows.
-- Every existing reader — the processor's bill (process_receipt_post: used × rate), the MD budget check
-- (0863), the register — keeps reading process_order_lines.rate and is unchanged.
--
-- One GST % per DC stays (process_orders.gst_rate_pct); the editor shows Net = Basic × (1 + GST) per step.
--
-- RATE CARD LINK (0875). trg_pol_rate_line derives rate_line_id by matching the line's rate against the
--   vendor's card. A summed rate is a price no single card line states — and could match one by
--   COINCIDENCE (85 + 20 = 105 = some other card's 105), which would be a false link. So for a chain
--   order rate_line_id is ALWAYS null. Each step's own rate is still filled from that step's card by the
--   editor (rate_auto = true until typed over, shown amber once it is not).
--
-- WHO WRITES IT. The editor's new-delivery path inserts these rows after the lines (RLS below); the draft
--   path goes through processing_draft_replace, re-created here (from its LIVE body) to take
--   `step_rates: [{sno, process_id, sub_category_id, basic_rate, rate_auto}]` per line. A row may only be
--   written while its order is a DRAFT — after that the rate is what the DC and the bill were made from.
--
-- Every function re-created here was started from its LIVE body (pg_get_functiondef, 2026-11-20).

-- ── table ────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.process_order_line_step_rates (
  id uuid primary key default gen_random_uuid(),
  line_id uuid not null references public.process_order_lines(id) on delete cascade,
  sno integer not null check (sno >= 1),
  process_id uuid not null references public.processes(id),
  sub_category_id uuid references public.process_sub_categories(id),
  basic_rate numeric(12, 3) not null default 0 check (basic_rate >= 0),
  rate_auto boolean not null default true,
  created_at timestamptz not null default now(),
  unique (line_id, sno)
);
create index if not exists process_order_line_step_rates_process_idx on public.process_order_line_step_rates (process_id);

alter table public.process_order_line_step_rates enable row level security;
-- location-scope: follows process_orders.location_id through its line (lv_process_order_lines).
-- Line-table delete = edit OR delete (AGENTS.md, 0678): the draft save deletes and re-inserts.
drop policy if exists polsr_select on public.process_order_line_step_rates;
create policy polsr_select on public.process_order_line_step_rates for select to authenticated
  using ((select public.has_permission('stores', 'view')) and public.lv_process_order_lines(line_id));
drop policy if exists polsr_insert on public.process_order_line_step_rates;
create policy polsr_insert on public.process_order_line_step_rates for insert to authenticated
  with check (((select public.has_permission('stores', 'create')) or (select public.has_permission('stores', 'edit')))
              and public.lv_process_order_lines(line_id));
drop policy if exists polsr_update on public.process_order_line_step_rates;
create policy polsr_update on public.process_order_line_step_rates for update to authenticated
  using ((select public.has_permission('stores', 'edit')) and public.lv_process_order_lines(line_id))
  with check ((select public.has_permission('stores', 'edit')) and public.lv_process_order_lines(line_id));
drop policy if exists polsr_delete on public.process_order_line_step_rates;
create policy polsr_delete on public.process_order_line_step_rates for delete to authenticated
  using (((select public.has_permission('stores', 'edit')) or (select public.has_permission('stores', 'delete')))
         and public.lv_process_order_lines(line_id));

-- ── the line's rate = Σ its steps ────────────────────────────────────────────────────────────────
create or replace function public.process_step_rates_sum()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_line uuid := coalesce(new.line_id, old.line_id);
  v_order uuid;
  v_status text;
  v_chain text;
  v_sum numeric;
begin
  select pol.process_order_id, po.status, po.chain_type into v_order, v_status, v_chain
    from public.process_order_lines pol join public.process_orders po on po.id = pol.process_order_id
   where pol.id = v_line;
  if v_order is null then
    -- The line itself is being deleted (cascade) — nothing to keep in step.
    return null;
  end if;
  if v_status <> 'draft' then
    raise exception 'Step rates can only be changed while the delivery is a draft' using errcode = 'P0001';
  end if;
  if v_chain is distinct from 'multiple' then
    return null;   -- a single-process line keeps its one typed rate; stray step rows do not price it
  end if;
  select coalesce(sum(basic_rate), 0) into v_sum from public.process_order_line_step_rates where line_id = v_line;
  update public.process_order_lines
     set rate = round(v_sum, 3), amount = round(sent_qty * v_sum, 2)
   where id = v_line and (rate is distinct from round(v_sum, 3) or amount is distinct from round(sent_qty * v_sum, 2));
  update public.process_orders po
     set total_amount = coalesce((select round(sum(x.amount), 2) from public.process_order_lines x where x.process_order_id = po.id), 0)
   where po.id = v_order;
  return null;
end;
$$;
revoke all on function public.process_step_rates_sum() from public, anon, authenticated;

drop trigger if exists trg_process_step_rates_sum on public.process_order_line_step_rates;
create trigger trg_process_step_rates_sum
  after insert or update or delete on public.process_order_line_step_rates
  for each row execute function public.process_step_rates_sum();

-- ── trg_pol_rate_line — live body + "a chain line links no card line" ───────────────────────────
CREATE OR REPLACE FUNCTION public.trg_pol_rate_line()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o record;
begin
  if tg_op = 'UPDATE'
     and new.rate is not distinct from old.rate
     and new.shade_group is not distinct from old.shade_group
     and new.process_id is not distinct from old.process_id
     and new.sales_order_id is not distinct from old.sales_order_id
     and new.rate_line_id is not distinct from old.rate_line_id then
    return new;
  end if;
  select vendor_id, process_type, sales_order_id, chain_type into o from public.process_orders where id = new.process_order_id;
  -- 0921: a chain line's rate is Σ its steps — a price no single card line states.
  if o.process_type = 'knitting' or o.chain_type = 'multiple' or (new.shade_group is null and new.process_id is null) then
    new.rate_line_id := null;
    return new;
  end if;
  new.rate_line_id := public.rate_card_line_for(
    o.vendor_id,
    case when new.shade_group is not null then 'shade' else 'process' end,
    case when new.shade_group is null then new.process_id end,
    new.shade_group,
    coalesce(new.sales_order_id, o.sales_order_id), new.rate,
    current_date,
    public.process_line_sub(new.process_order_id, new.process_id));
  return new;
end;
$function$;

-- ── processing_draft_replace — live body + step_rates per line ──────────────────────────────────
CREATE OR REPLACE FUNCTION public.processing_draft_replace(p_order_id uuid, p_header jsonb, p_lines jsonb, p_chain jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o     record;
  l     jsonb;
  c     jsonb;
  sr    jsonb;
  v_kg  uuid;
  v_i   integer := 0;
  v_tot numeric := 0;
  v_kind text;
  v_line uuid;
  v_chain text;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to change a processing delivery' using errcode = '42501';
  end if;
  select * into o from public.process_orders where id = p_order_id for update;
  if o.id is null or o.process_id is null or not public.is_current_location(o.location_id) then
    raise exception 'Processing delivery not found in your unit' using errcode = 'P0002';
  end if;
  if o.status <> 'draft' then
    raise exception 'Delivery % is %: only a draft can be changed', coalesce(o.code, ''), o.status using errcode = 'P0001';
  end if;
  if o.rate_approval = 'pending' then
    raise exception 'Delivery % is with the MD for its rates — it cannot be changed until then', coalesce(o.code, '') using errcode = 'P0001';
  end if;
  if exists (select 1 from public.dc_line_items x join public.process_order_lines pol on pol.id = x.process_order_line_id
              where pol.process_order_id = o.id) then
    raise exception 'A DC has been raised on % — it can no longer be changed', coalesce(o.code, 'this delivery') using errcode = 'P0001';
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then
    raise exception 'Enter a Dispatch Weight on at least one line' using errcode = 'P0001';
  end if;
  select id into v_kg from public.uoms where lower(code) = 'kg' order by is_active desc limit 1;
  v_kind := o.process_type;
  v_chain := coalesce(nullif(p_header->>'chain_type', ''), o.chain_type);

  -- The header first (0921): the step-rate trigger reads chain_type to decide whether Σ prices the line.
  update public.process_orders set chain_type = v_chain where id = o.id;

  delete from public.process_order_lines where process_order_id = o.id;   -- step rates cascade
  delete from public.process_order_chain_steps where process_order_id = o.id;

  for l in select * from jsonb_array_elements(p_lines) loop
    insert into public.process_order_lines
      (process_order_id, item_id, description, sent_qty, received_qty, uom_id, rate, amount, sort_order, process_id,
       color_name, shade_group, shade_id, sales_order_id, program_kg, target_gsm, target_dia)
    values
      (o.id, (l->>'item_id')::uuid, upper(btrim(coalesce(l->>'description', ''))), round((l->>'dispatch_kg')::numeric, 3), 0, v_kg,
       coalesce(nullif(l->>'rate', '')::numeric, 0),
       round((l->>'dispatch_kg')::numeric * coalesce(nullif(l->>'rate', '')::numeric, 0), 2),
       v_i, o.process_id,
       case when v_kind = 'dyeing' then nullif(upper(btrim(coalesce(l->>'color_name', ''))), '') end,
       case when v_kind = 'dyeing' then nullif(l->>'shade_group', '') end,
       case when v_kind = 'dyeing' then nullif(l->>'shade_id', '')::uuid end,
       nullif(l->>'re_id', '')::uuid, nullif(l->>'program_kg', '')::numeric,
       nullif(l->>'target_gsm', '')::numeric, nullif(upper(btrim(coalesce(l->>'target_dia', ''))), ''))
    returning id into v_line;
    -- 0921: a chain line's step rates (the trigger then sets the line's rate / amount to Σ).
    if v_chain = 'multiple' and jsonb_typeof(l->'step_rates') = 'array' then
      for sr in select * from jsonb_array_elements(l->'step_rates') loop
        insert into public.process_order_line_step_rates (line_id, sno, process_id, sub_category_id, basic_rate, rate_auto)
        values (v_line, (sr->>'sno')::integer, (sr->>'process_id')::uuid, nullif(sr->>'sub_category_id', '')::uuid,
                round(coalesce(nullif(sr->>'basic_rate', '')::numeric, 0), 3), coalesce((sr->>'rate_auto')::boolean, true));
      end loop;
    end if;
    v_i := v_i + 1;
  end loop;

  v_i := 0;
  for c in select * from jsonb_array_elements(coalesce(p_chain, '[]'::jsonb)) loop
    v_i := v_i + 1;
    insert into public.process_order_chain_steps (process_order_id, sno, process_id, sub_category_id, loss_pct)
    values (o.id, v_i, (c->>'process_id')::uuid, nullif(c->>'sub_category_id', '')::uuid, coalesce(nullif(c->>'loss_pct', '')::numeric, 0));
  end loop;

  -- 0921: the total from the stored lines, so a chain's Σ step rates is what it adds up.
  select coalesce(sum(x.amount), 0) into v_tot from public.process_order_lines x where x.process_order_id = o.id;

  update public.process_orders set
    vendor_id        = coalesce(nullif(p_header->>'vendor_id', '')::uuid, vendor_id),
    chain_type       = v_chain,
    sub_category_id  = nullif(p_header->>'sub_category_id', '')::uuid,
    sales_order_id   = nullif(p_header->>'sales_order_id', '')::uuid,
    order_date       = coalesce(nullif(p_header->>'order_date', '')::date, order_date),
    expected_date    = nullif(p_header->>'expected_date', '')::date,
    allowed_loss_pct = nullif(p_header->>'allowed_loss_pct', '')::numeric,
    gst_rate_pct     = nullif(p_header->>'gst_rate_pct', '')::numeric,
    notes            = nullif(upper(btrim(coalesce(p_header->>'notes', ''))), ''),
    total_amount     = round(v_tot, 2),
    rate_approval    = null,
    rate_approval_note = null
   where id = o.id;
end;
$function$;
revoke all on function public.processing_draft_replace(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.processing_draft_replace(uuid, jsonb, jsonb, jsonb) to authenticated;
