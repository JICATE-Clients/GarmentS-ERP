-- 0874 — Processing Delivery: Sub Process, and Shade No through a Shade master.
-- Plan: doc/process/processing-subprocess-shade-plan.md (user decisions 2026-11-19:
-- D1 Shade master with "+ Add Shade", D2 Sub Process optional, D3 no sub-process rates).
--
-- 1. dye_shades — Master Data ▸ Materials ▸ Shades. A Shade No (the lab-dip shade code
--    the dyer works to) belongs to ONE of Rate Confirmation's five shade groups, so a
--    dyeing line that names its Shade No gets its group, and through it the confirmed
--    dyeing rate, without the operator choosing the group again. Colour and buyer are
--    optional context. Shared master data: no location_id.
-- 2. Sub Process — `process_sub_categories` (0227: DYEING ▸ WITH BIOWASH …), already on
--    Fabric BOM route steps (0583). Now on the delivery header and on each chain step.
--    NULL = the plain process, which is what a BOM route step with no sub-category means.
-- 3. process_order_lines.shade_id — the line's Shade No. shade_group stays on the line as
--    the value the rate was priced at (it may be changed for a lot that differs).
-- 4. processing_draft_replace — re-created FROM ITS LIVE BODY (0869) with the three new
--    values carried; nothing else changes.
-- 5. processing_re_options — the open REs whose CURRENT Fabric BOM routes fabric through
--    a process (+ sub-process). "Current" exactly as currentFabricBom() decides it: the
--    RE's latest garment order, then its latest non-draft BOM by bom_date, created_at.

-- ---------- 1. Shade master ----------
create table if not exists public.dye_shades (
  id           uuid primary key default gen_random_uuid(),
  shade_no     text not null,
  shade_group  text not null check (shade_group in ('white_bleach','light_pastels','medium_brights','dark_extra_dark','special_melange')),
  color_name   text,
  customer_id  uuid references public.customers(id) on delete set null,
  inactive     boolean not null default false,
  created_at   timestamptz not null default now(),
  created_by   uuid default auth.uid(),
  updated_at   timestamptz not null default now()
);
create unique index if not exists uq_dye_shades_shade_no on public.dye_shades (upper(btrim(shade_no)));
create index if not exists idx_dye_shades_customer on public.dye_shades (customer_id);
create trigger trg_dye_shades_updated before update on public.dye_shades
  for each row execute function public.set_updated_at();

alter table public.dye_shades enable row level security;
create policy dye_shades_read   on public.dye_shades for select to authenticated using (true);
create policy dye_shades_insert on public.dye_shades for insert to authenticated with check (public.has_permission('masters','create'));
create policy dye_shades_update on public.dye_shades for update to authenticated using (public.has_permission('masters','edit')) with check (public.has_permission('masters','edit'));
create policy dye_shades_delete on public.dye_shades for delete to authenticated using (public.has_permission('masters','delete'));

-- ---------- 2 + 3. Columns ----------
alter table public.process_orders
  add column if not exists sub_category_id uuid references public.process_sub_categories(id) on delete set null;
alter table public.process_order_chain_steps
  add column if not exists sub_category_id uuid references public.process_sub_categories(id) on delete set null;
alter table public.process_order_lines
  add column if not exists shade_id uuid references public.dye_shades(id) on delete restrict;
create index if not exists idx_process_order_lines_shade on public.process_order_lines (shade_id) where shade_id is not null;

-- ---------- 4. Draft replace (live body of 0869 + sub_category_id / shade_id) ----------
create or replace function public.processing_draft_replace(p_order_id uuid, p_header jsonb, p_lines jsonb, p_chain jsonb)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  o     record;
  l     jsonb;
  c     jsonb;
  v_kg  uuid;
  v_i   integer := 0;
  v_tot numeric := 0;
  v_kind text;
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

  delete from public.process_order_lines where process_order_id = o.id;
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
       nullif(l->>'target_gsm', '')::numeric, nullif(upper(btrim(coalesce(l->>'target_dia', ''))), ''));
    v_tot := v_tot + (l->>'dispatch_kg')::numeric * coalesce(nullif(l->>'rate', '')::numeric, 0);
    v_i := v_i + 1;
  end loop;

  v_i := 0;
  for c in select * from jsonb_array_elements(coalesce(p_chain, '[]'::jsonb)) loop
    v_i := v_i + 1;
    insert into public.process_order_chain_steps (process_order_id, sno, process_id, sub_category_id, loss_pct)
    values (o.id, v_i, (c->>'process_id')::uuid, nullif(c->>'sub_category_id', '')::uuid, coalesce(nullif(c->>'loss_pct', '')::numeric, 0));
  end loop;

  update public.process_orders set
    vendor_id        = coalesce(nullif(p_header->>'vendor_id', '')::uuid, vendor_id),
    chain_type       = coalesce(nullif(p_header->>'chain_type', ''), chain_type),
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

-- ---------- 5. RE options for a process (+ sub-process) ----------
-- SECURITY INVOKER: RLS on sales_orders / the BOM tables still decides what the caller sees.
create or replace function public.processing_re_options(p_process_id uuid, p_sub_category_id uuid default null)
 returns setof uuid
 language sql
 stable
 set search_path to ''
as $function$
  with cur_go as (
    select distinct on (g.sales_order_id) g.sales_order_id, g.id
      from public.garment_order_amendments g
     order by g.sales_order_id, g.created_at desc
  ), cur_bom as (
    select distinct on (b.garment_order_id) b.garment_order_id, b.id
      from public.order_fabric_boms b
     where b.is_draft = false
     -- plain DESC (nulls first), exactly as PostgREST's .order(ascending:false) in currentFabricBom()
     order by b.garment_order_id, b.bom_date desc, b.created_at desc
  )
  select distinct cg.sales_order_id
    from cur_go cg
    join cur_bom cb on cb.garment_order_id = cg.id
    join public.order_fabric_bom_processes r on r.bom_id = cb.id
   where r.process_id = p_process_id
     and r.sub_category_id is not distinct from p_sub_category_id;
$function$;

revoke all on function public.processing_re_options(uuid, uuid) from public, anon;
grant execute on function public.processing_re_options(uuid, uuid) to authenticated;
