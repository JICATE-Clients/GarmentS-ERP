-- 0915 — SUB-PROCESSES ON THE RATE PATH (user 2026-11-20: "do in all areas, the sub process will
-- list without any issue"; scope chosen the same day: "Rate path first").
--
-- A process master row may carry sub-processes (process_sub_categories, 0227): DYEING ▸ WITH BIOWASH,
-- WASHING ▸ BIOWASH. Until now only the Fabric BOM route (0583) and Processing Delivery (0874) could
-- hold one. This carries it through the money path, so a WITH BIOWASH step is priced as one:
--
--   1. RATE CONFIRMATION — a line may name a sub-process. A dyer's card holds "Dark / Extra Dark"
--      and "Dark / Extra Dark · WITH BIOWASH" side by side (shade mode, the sub must belong to a
--      dyeing process); a processor's holds "WASHING" and "WASHING · BIOWASH" (process mode, the
--      sub must belong to that process). Knitting (category mode) takes none.
--   2. ORDER BUDGET — `order_budget_lines.sub_category_id`, filled by the Fabric BOM pull.
--   3. IWO FABRIC BOM — `iwo_fabric_bom_processes.sub_category_id`, as the order Fabric BOM has.
--
-- MATCHING RULES, stated once:
--   * Rate card → delivery line: EXACT. A WITH BIOWASH delivery takes the WITH BIOWASH rate, never the
--     plain dyeing rate (that would under-price it). No line → no card rate → typed, gated as today.
--   * Budget → delivery line: exact first; a sub-process delivery against a budget pulled before this
--     migration (whose lines carry no sub) falls back to the plain line. The budget is a CEILING, so
--     the fallback can only send more lines to the MD, never fewer.
--   * A delivery with NO sub-process behaves exactly as before (every function below defaults p_sub
--     to null and matches the old way).
--
-- Every function is re-created from its LIVE body (pg_get_functiondef, 2026-11-20); only the
-- sub-process is added. Grants are restored exactly as they were.

-- ─── 1. Columns ─────────────────────────────────────────────────────────────

alter table public.process_rate_confirmation_lines
  add column if not exists sub_category_id uuid references public.process_sub_categories(id);
alter table public.order_budget_lines
  add column if not exists sub_category_id uuid references public.process_sub_categories(id);
alter table public.iwo_fabric_bom_processes
  add column if not exists sub_category_id uuid references public.process_sub_categories(id);

-- A card holds each (key, sub-process) once. NULL sub = the plain process.
drop index if exists public.uq_prcl_shade;
drop index if exists public.uq_prcl_process;
create unique index uq_prcl_shade on public.process_rate_confirmation_lines
  (confirmation_id, shade_group, coalesce(sub_category_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where shade_group is not null;
create unique index uq_prcl_process on public.process_rate_confirmation_lines
  (confirmation_id, process_id, coalesce(sub_category_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where process_id is not null;
alter table public.process_rate_confirmation_lines
  drop constraint if exists prcl_no_sub_on_category;
alter table public.process_rate_confirmation_lines
  add constraint prcl_no_sub_on_category check (category_id is null or sub_category_id is null);

-- ─── 2. Which sub-process a delivery line is run as ────────────────────────
-- The chain step naming the line's process, else the delivery's own sub-process when the line is
-- on the delivery's main process. One rule, read by the rate-line triggers and the budget gate.

create or replace function public.process_line_sub(p_order_id uuid, p_line_process uuid)
returns uuid
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(
           (select cs.sub_category_id
              from public.process_order_chain_steps cs
             where cs.process_order_id = po.id
               and cs.process_id = coalesce(p_line_process, po.process_id)
               and cs.sub_category_id is not null
             order by cs.sno
             limit 1),
           case when p_line_process is null or p_line_process = po.process_id then po.sub_category_id end)
    from public.process_orders po
   where po.id = p_order_id
$function$;
revoke all on function public.process_line_sub(uuid, uuid) from public, anon;
grant execute on function public.process_line_sub(uuid, uuid) to authenticated, service_role;

-- ─── 3. Confirmed-rate readers (return type grows: drop + create) ──────────

drop function if exists public.dyeing_confirmed_rates(uuid, date);
create function public.dyeing_confirmed_rates(p_vendor_id uuid, p_on date default current_date)
returns table(shade_group text, sales_order_id uuid, basic_rate numeric, gst_rate_pct numeric, code text, confirmed_on date, sub_category_id uuid)
language sql
stable
set search_path to ''
as $function$
  select distinct on (l.shade_group, l.sub_category_id, c.sales_order_id)
         l.shade_group, c.sales_order_id, l.basic_rate, l.gst_rate_pct, c.code, c.confirmed_on, l.sub_category_id
    from public.process_rate_confirmations c
    join public.process_rate_confirmation_lines l on l.confirmation_id = c.id
   where c.vendor_id = p_vendor_id
     and c.pricing_mode = 'shade'
     and l.shade_group is not null
     and c.confirmed_on <= p_on
     and (c.validity = 'until_further_notice'
          or c.validity = 'this_order'
          or (c.validity = 'until_date' and c.valid_until >= p_on))
   order by l.shade_group, l.sub_category_id, c.sales_order_id, c.confirmed_on desc, c.created_at desc
$function$;
revoke all on function public.dyeing_confirmed_rates(uuid, date) from public, anon;
grant execute on function public.dyeing_confirmed_rates(uuid, date) to authenticated, service_role;

drop function if exists public.process_confirmed_rates(uuid, date);
create function public.process_confirmed_rates(p_vendor_id uuid, p_on date default current_date)
returns table(process_id uuid, sales_order_id uuid, basic_rate numeric, gst_rate_pct numeric, code text, confirmed_on date, sub_category_id uuid)
language sql
stable
set search_path to ''
as $function$
  select distinct on (l.process_id, l.sub_category_id, c.sales_order_id)
         l.process_id, c.sales_order_id, l.basic_rate, l.gst_rate_pct, c.code, c.confirmed_on, l.sub_category_id
    from public.process_rate_confirmations c
    join public.process_rate_confirmation_lines l on l.confirmation_id = c.id
   where c.vendor_id = p_vendor_id
     and c.pricing_mode = 'process'
     and l.process_id is not null
     and c.confirmed_on <= p_on
     and (c.validity = 'until_further_notice'
          or c.validity = 'this_order'
          or (c.validity = 'until_date' and c.valid_until >= p_on))
   order by l.process_id, l.sub_category_id, c.sales_order_id, c.confirmed_on desc, c.created_at desc
$function$;
revoke all on function public.process_confirmed_rates(uuid, date) from public, anon;
grant execute on function public.process_confirmed_rates(uuid, date) to authenticated, service_role;

-- ─── 4. The card line a delivery's rate stands on (exact sub-process) ──────

drop function if exists public.rate_card_line_for(uuid, text, uuid, text, uuid, numeric, date);
create function public.rate_card_line_for(p_vendor uuid, p_mode text, p_key uuid, p_shade text, p_re uuid, p_rate numeric,
                                          p_on date default current_date, p_sub uuid default null)
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $function$
  select case when abs(x.basic_rate - coalesce(p_rate, -1)) < 0.005 then x.id end
    from (
      select l.id, l.basic_rate
        from public.process_rate_confirmations c
        join public.process_rate_confirmation_lines l on l.confirmation_id = c.id
       where p_vendor is not null
         and c.vendor_id = p_vendor
         and c.pricing_mode = p_mode
         and case p_mode when 'category' then l.category_id = p_key
                         when 'process'  then l.process_id = p_key
                         else l.shade_group = p_shade end
         and (p_mode = 'category' or l.sub_category_id is not distinct from p_sub)
         and c.confirmed_on <= p_on
         and (c.validity = 'until_further_notice'
              or (c.validity = 'this_order' and c.sales_order_id = p_re)
              or (c.validity = 'until_date' and c.valid_until >= p_on))
       order by (c.sales_order_id is not null) desc, c.confirmed_on desc, c.created_at desc
       limit 1
    ) x;
$function$;
revoke all on function public.rate_card_line_for(uuid, text, uuid, text, uuid, numeric, date, uuid) from public, anon, authenticated;
grant execute on function public.rate_card_line_for(uuid, text, uuid, text, uuid, numeric, date, uuid) to service_role;

create or replace function public.trg_pol_rate_line()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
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
  select vendor_id, process_type, sales_order_id into o from public.process_orders where id = new.process_order_id;
  if o.process_type = 'knitting' or (new.shade_group is null and new.process_id is null) then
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

create or replace function public.trg_po_vendor_rate_lines()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  update public.process_order_knit_fabrics f
     set rate_line_id = public.rate_card_line_for(new.vendor_id, 'category', i.category_id, null, f.sales_order_id, f.rate_per_kg)
    from public.items i
   where f.process_order_id = new.id and i.id = f.fabric_item_id;
  if new.process_type <> 'knitting' then
    update public.process_order_lines l
       set rate_line_id = public.rate_card_line_for(
             new.vendor_id,
             case when l.shade_group is not null then 'shade' else 'process' end,
             case when l.shade_group is null then l.process_id end,
             l.shade_group, coalesce(l.sales_order_id, new.sales_order_id), l.rate,
             current_date,
             public.process_line_sub(new.id, l.process_id))
     where l.process_order_id = new.id and (l.shade_group is not null or l.process_id is not null);
  end if;
  return null;
end;
$function$;

-- ─── 5. Budget ceilings (exact sub-process, plain fallback for older budgets) ─

drop function if exists public.process_budget_rate(uuid, uuid, uuid);
create function public.process_budget_rate(p_sales_order_id uuid, p_process_id uuid, p_item_id uuid default null, p_sub uuid default null)
returns numeric
language sql
stable
security definer
set search_path to ''
as $function$
  with cand as (
    select bl.rate, bl.sub_category_id
      from public.garment_order_amendments goa
      join public.order_budget_orders bo on bo.garment_order_id = goa.id
      join public.order_budgets b on b.id = bo.budget_id and b.status = 'approved'
      join public.order_budget_lines bl on bl.budget_id = b.id
                                      and bl.garment_order_id = goa.id
                                      and bl.source = 'fabric_process'
                                      and bl.process_id = p_process_id
                                      and (p_item_id is null or bl.item_id = p_item_id)
                                      and bl.rate is not null
                                      and coalesce(bl.rate_type, 'per_unit') = 'per_unit'
     where goa.sales_order_id = p_sales_order_id
  ),
  pick as (
    select * from cand
     where sub_category_id is not distinct from p_sub
        or (p_sub is not null and sub_category_id is null
            and not exists (select 1 from cand c2 where c2.sub_category_id = p_sub))
        or (p_sub is null and not exists (select 1 from cand c3 where c3.sub_category_id is null))
  )
  select max(rate) from pick having count(distinct rate) = 1
$function$;
revoke all on function public.process_budget_rate(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.process_budget_rate(uuid, uuid, uuid, uuid) to authenticated, service_role;

drop function if exists public.dyeing_budget_rate(uuid, text, uuid);
create function public.dyeing_budget_rate(p_sales_order_id uuid, p_color_name text, p_item_id uuid default null, p_sub uuid default null)
returns numeric
language sql
stable
security definer
set search_path to ''
as $function$
  with cand as (
    select bl.rate, bl.sub_category_id
      from public.garment_order_amendments goa
      join public.order_budget_orders bo on bo.garment_order_id = goa.id
      join public.order_budgets b on b.id = bo.budget_id and b.status = 'approved'
      join public.order_budget_lines bl on bl.budget_id = b.id
                                      and bl.garment_order_id = goa.id
                                      and bl.source = 'fabric_process'
                                      and (p_item_id is null or bl.item_id = p_item_id)
                                      and bl.rate is not null
                                      and coalesce(bl.rate_type, 'per_unit') = 'per_unit'
                                      and (coalesce(bl.basis, '') <> 'color'
                                           or upper(btrim(coalesce(bl.combo, ''))) = upper(btrim(coalesce(p_color_name, ''))))
      join public.processes p on p.id = bl.process_id and p.is_dyeing
     where goa.sales_order_id = p_sales_order_id
  ),
  pick as (
    select * from cand
     where sub_category_id is not distinct from p_sub
        or (p_sub is not null and sub_category_id is null
            and not exists (select 1 from cand c2 where c2.sub_category_id = p_sub))
        or (p_sub is null and not exists (select 1 from cand c3 where c3.sub_category_id is null))
  )
  select max(rate) from pick having count(distinct rate) = 1
$function$;
revoke all on function public.dyeing_budget_rate(uuid, text, uuid, uuid) from public, anon;
grant execute on function public.dyeing_budget_rate(uuid, text, uuid, uuid) to authenticated, service_role;

create or replace function public.process_rate_lines(p_order_id uuid)
returns table(line_id uuid, label text, detail text, sales_order_id uuid, qty numeric, basic_rate numeric, net_rate numeric, budget_rate numeric, over_budget boolean)
language sql
stable
security definer
set search_path to ''
as $function$
  select l.id,
         coalesce(nullif(btrim(l.description), ''), i.name, 'Line'),
         case when po.process_type = 'dyeing'
              then concat_ws(' · ', l.color_name,
                     case l.shade_group when 'white_bleach' then 'White / Bleach' when 'light_pastels' then 'Light / Pastels'
                       when 'medium_brights' then 'Medium / Brights' when 'dark_extra_dark' then 'Dark / Extra Dark'
                       when 'special_melange' then 'Special / Melange' end,
                     '[' || sc.sub_category || ']')
              else coalesce(pr.name, ph.name) || coalesce(' [' || sc.sub_category || ']', '') end,
         coalesce(l.sales_order_id, po.sales_order_id),
         l.sent_qty,
         coalesce(l.rate, 0),
         round(coalesce(l.rate, 0) * (1 + coalesce(po.gst_rate_pct, 0) / 100), 4),
         br.rate,
         (br.rate is null or round(coalesce(l.rate, 0) * (1 + coalesce(po.gst_rate_pct, 0) / 100), 4) > br.rate + 0.00001)
    from public.process_order_lines l
    join public.process_orders po on po.id = l.process_order_id
    left join public.items i on i.id = l.item_id
    left join public.processes pr on pr.id = l.process_id
    left join public.processes ph on ph.id = po.process_id
    cross join lateral (select public.process_line_sub(po.id, l.process_id) as sub_id) ls
    left join public.process_sub_categories sc on sc.id = ls.sub_id
    cross join lateral (
      select case when coalesce(l.sales_order_id, po.sales_order_id) is null then null
                  when po.process_type = 'dyeing'
                    then public.dyeing_budget_rate(coalesce(l.sales_order_id, po.sales_order_id), l.color_name, l.item_id, ls.sub_id)
                  when coalesce(l.process_id, po.process_id) is not null
                    then public.process_budget_rate(coalesce(l.sales_order_id, po.sales_order_id), coalesce(l.process_id, po.process_id), l.item_id, ls.sub_id)
             end as rate
    ) br
   where l.process_order_id = p_order_id
   order by l.sort_order
$function$;
revoke all on function public.process_rate_lines(uuid) from public, anon, authenticated;
grant execute on function public.process_rate_lines(uuid) to service_role;

-- ─── 6. Saving and revising a card ─────────────────────────────────────────
-- A line's key is now "<category | shade | process>|<sub-process or blank>".

create or replace function public.rate_confirmation_save(p_id uuid, p_header jsonb, p_lines jsonb)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  c_uuid constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  cur record;
  v_vendor uuid;
  v_mode text := p_header->>'pricing_mode';
  v_validity text := coalesce(nullif(p_header->>'validity', ''), 'until_further_notice');
  v_so uuid;
  v_until date;
  v_on date;
  v_remarks text := nullif(upper(btrim(coalesce(p_header->>'remarks', ''))), '');
  v_what text;
  v_keys text[] := '{}';
  v_key text;
  v_sub uuid;
  v_full text;
  v_rate numeric;
  v_gst numeric;
  v_floor date;
  e record;
  v_id uuid;
begin
  if not public.has_permission('stores', case when p_id is null then 'create' else 'edit' end) then
    raise exception 'You do not have permission to confirm job-work rates' using errcode = '42501';
  end if;

  if coalesce(p_header->>'vendor_id', '') !~ c_uuid then
    raise exception 'Pick the vendor' using errcode = 'P0001';
  end if;
  v_vendor := (p_header->>'vendor_id')::uuid;
  if v_mode is null or v_mode not in ('category', 'shade', 'process') then
    raise exception 'Pick the pricing' using errcode = 'P0001';
  end if;
  if v_validity not in ('this_order', 'until_date', 'until_further_notice') then
    raise exception 'Pick how long the rate is valid' using errcode = 'P0001';
  end if;
  if nullif(p_header->>'confirmed_on', '') is null then
    raise exception 'Enter the Confirmed On date' using errcode = 'P0001';
  end if;
  v_on := (p_header->>'confirmed_on')::date;
  if v_validity = 'this_order' then
    if coalesce(p_header->>'sales_order_id', '') !~ c_uuid then
      raise exception 'Pick the RE this rate is for' using errcode = 'P0001';
    end if;
    v_so := (p_header->>'sales_order_id')::uuid;
  end if;
  if v_validity = 'until_date' then
    if nullif(p_header->>'valid_until', '') is null then
      raise exception 'Enter the date the rate is valid until' using errcode = 'P0001';
    end if;
    v_until := (p_header->>'valid_until')::date;
    if v_until < v_on then
      raise exception 'Valid Until cannot be before Confirmed On' using errcode = 'P0001';
    end if;
  end if;

  if p_id is not null then
    select * into cur from public.process_rate_confirmations where id = p_id for update;
    if not found then
      raise exception 'That rate confirmation could not be changed — it may have been deleted' using errcode = 'P0002';
    end if;
    if cur.rev_no > 0 then
      if v_vendor <> cur.vendor_id or v_mode <> cur.pricing_mode then
        raise exception '% is a revision — its vendor and pricing cannot change', coalesce(cur.code, 'This card')
          using errcode = 'P0001';
      end if;
      if v_on is distinct from cur.confirmed_on then
        if v_on < v_today then
          raise exception 'A revision''s Effective From cannot be before today (%)', to_char(v_today, 'DD/MM/YYYY')
            using errcode = 'P0001';
        end if;
        select max(confirmed_on) into v_floor from public.process_rate_confirmations
         where (id = cur.revision_of or (revision_of = cur.revision_of and rev_no < cur.rev_no));
        if v_floor is not null and v_on < v_floor then
          raise exception 'A revision''s Effective From cannot be before the card it revises (%)', to_char(v_floor, 'DD/MM/YYYY')
            using errcode = 'P0001';
        end if;
      end if;
    end if;
  end if;

  v_what := case v_mode when 'category' then 'fabric category' when 'shade' then 'shade group' else 'process' end;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Enter a rate for at least one %', v_what using errcode = 'P0001';
  end if;
  for e in select value as l from jsonb_array_elements(p_lines) loop
    v_key := e.l->>'key';
    if v_mode = 'shade' then
      if v_key is null or v_key not in ('white_bleach', 'light_pastels', 'medium_brights', 'dark_extra_dark', 'special_melange') then
        raise exception 'Every line needs its %', v_what using errcode = 'P0001';
      end if;
    else
      if coalesce(v_key, '') !~ c_uuid then
        raise exception 'Every line needs its %', v_what using errcode = 'P0001';
      end if;
      v_key := v_key::uuid::text;
    end if;
    -- 0915: the line's sub-process — none on knitting; a dyeing one on a shade line; the process's own on a process line.
    v_sub := null;
    if coalesce(e.l->>'sub_category_id', '') <> '' then
      if v_mode = 'category' then
        raise exception 'A knitting rate takes no sub-process' using errcode = 'P0001';
      end if;
      if e.l->>'sub_category_id' !~ c_uuid then
        raise exception 'A sub-process on this confirmation could not be read' using errcode = 'P0001';
      end if;
      v_sub := (e.l->>'sub_category_id')::uuid;
      if v_mode = 'process' and not exists (select 1 from public.process_sub_categories s where s.id = v_sub and s.process_id = v_key::uuid) then
        raise exception 'A sub-process does not belong to its process' using errcode = 'P0001';
      end if;
      if v_mode = 'shade' and not exists (select 1 from public.process_sub_categories s join public.processes p on p.id = s.process_id
                                           where s.id = v_sub and p.is_dyeing) then
        raise exception 'A shade line''s sub-process must be a dyeing sub-process' using errcode = 'P0001';
      end if;
    end if;
    v_full := v_key || '|' || coalesce(v_sub::text, '');
    if v_full = any (v_keys) then
      raise exception 'A % is on this confirmation twice', v_what using errcode = 'P0001';
    end if;
    v_keys := v_keys || v_full;
    v_rate := case when jsonb_typeof(e.l->'basic_rate') = 'number' then (e.l->>'basic_rate')::numeric end;
    if v_rate is null or not (v_rate > 0) then
      raise exception 'Every Basic Rate must be more than 0' using errcode = 'P0001';
    end if;
    v_gst := case when jsonb_typeof(e.l->'gst_rate_pct') = 'number' then (e.l->>'gst_rate_pct')::numeric end;
    if v_gst is null or not (v_gst >= 0 and v_gst <= 28) then
      raise exception 'GST %% must be between 0 and 28' using errcode = 'P0001';
    end if;
  end loop;

  if p_id is null then
    insert into public.process_rate_confirmations
      (vendor_id, pricing_mode, validity, sales_order_id, valid_until, confirmed_on, remarks)
    values (v_vendor, v_mode, v_validity, v_so, v_until, v_on, v_remarks)
    returning id into v_id;
  else
    v_id := cur.id;
    update public.process_rate_confirmations
       set vendor_id = v_vendor, pricing_mode = v_mode, validity = v_validity, sales_order_id = v_so,
           valid_until = v_until, confirmed_on = v_on, remarks = v_remarks
     where id = v_id;

    delete from public.process_rate_confirmation_lines l
     where l.confirmation_id = v_id
       and coalesce(case v_mode when 'category' then l.category_id::text
                                when 'shade' then l.shade_group
                                else l.process_id::text end, '') || '|' || coalesce(l.sub_category_id::text, '') <> all (v_keys);
  end if;

  for e in select value as l, ordinality as n from jsonb_array_elements(p_lines) with ordinality loop
    v_key := case when v_mode = 'shade' then e.l->>'key' else (e.l->>'key')::uuid::text end;
    v_sub := case when coalesce(e.l->>'sub_category_id', '') <> '' then (e.l->>'sub_category_id')::uuid end;
    v_rate := round((e.l->>'basic_rate')::numeric, 2);
    v_gst := round((e.l->>'gst_rate_pct')::numeric, 2);
    update public.process_rate_confirmation_lines l
       set sno = e.n, basic_rate = v_rate, gst_rate_pct = v_gst
     where l.confirmation_id = v_id
       and case v_mode when 'category' then l.category_id::text
                       when 'shade' then l.shade_group
                       else l.process_id::text end = v_key
       and l.sub_category_id is not distinct from v_sub
       and (l.sno, l.basic_rate, l.gst_rate_pct) is distinct from (e.n::int, v_rate, v_gst);
    if not found and not exists (
         select 1 from public.process_rate_confirmation_lines l
          where l.confirmation_id = v_id
            and case v_mode when 'category' then l.category_id::text
                            when 'shade' then l.shade_group
                            else l.process_id::text end = v_key
            and l.sub_category_id is not distinct from v_sub) then
      insert into public.process_rate_confirmation_lines
        (confirmation_id, sno, category_id, shade_group, process_id, sub_category_id, basic_rate, gst_rate_pct)
      values (v_id, e.n,
              case when v_mode = 'category' then v_key::uuid end,
              case when v_mode = 'shade' then v_key end,
              case when v_mode = 'process' then v_key::uuid end,
              v_sub,
              v_rate, v_gst);
    end if;
  end loop;
  return v_id;
end;
$function$;

create or replace function public.rate_confirmation_revise(p_id uuid, p_effective date)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  s record;
  v_root uuid;
  v_root_code text;
  v_rev int;
  v_id uuid;
begin
  if not public.has_permission('stores', 'create') then
    raise exception 'You do not have permission to revise job-work rates' using errcode = '42501';
  end if;
  select * into s from public.process_rate_confirmations where id = p_id;
  if not found then
    raise exception 'Rate confirmation not found' using errcode = 'P0002';
  end if;
  if p_effective is null then
    raise exception 'Enter the Effective From date' using errcode = 'P0001';
  end if;
  if p_effective < v_today then
    raise exception 'Effective From cannot be before today (%)', to_char(v_today, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  if p_effective < s.confirmed_on then
    raise exception 'Effective From cannot be before % was confirmed (%)', coalesce(s.code, 'the card it revises'),
      to_char(s.confirmed_on, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;
  if s.valid_until is not null and s.valid_until < p_effective then
    raise exception '% is valid only until % — a revision from % would never be in force', coalesce(s.code, 'This card'),
      to_char(s.valid_until, 'DD/MM/YYYY'), to_char(p_effective, 'DD/MM/YYYY') using errcode = 'P0001';
  end if;

  v_root := coalesce(s.revision_of, s.id);
  select code into v_root_code from public.process_rate_confirmations where id = v_root for update;
  select coalesce(max(rev_no), 0) + 1 into v_rev
    from public.process_rate_confirmations where revision_of = v_root;

  insert into public.process_rate_confirmations
    (code, vendor_id, pricing_mode, validity, sales_order_id, valid_until, confirmed_on, remarks, revision_of, rev_no)
  values
    (v_root_code || '-REV-' || lpad(v_rev::text, 2, '0'), s.vendor_id, s.pricing_mode, s.validity, s.sales_order_id,
     s.valid_until, p_effective, s.remarks, v_root, v_rev)
  returning id into v_id;

  insert into public.process_rate_confirmation_lines
    (confirmation_id, sno, category_id, shade_group, process_id, sub_category_id, basic_rate, gst_rate_pct)
  select v_id, l.sno, l.category_id, l.shade_group, l.process_id, l.sub_category_id, l.basic_rate, l.gst_rate_pct
    from public.process_rate_confirmation_lines l
   where l.confirmation_id = s.id
   order by l.sno;
  return v_id;
end;
$function$;
