-- ============================================================================
-- 5007 — Ask GarmentS: capacity in PIECES, and cross-unit read functions
-- (GarmentS-only, 2026-12-03; approved by the user to apply to oxgqrffsrrcfahjevwsb)
-- ============================================================================
-- 1. unit_capacity gains pieces_per_day and working_days_per_week. Capacity is
--    stated the way the floor states it ("Unit 3 makes 450 pieces a day, Monday
--    to Saturday"), so no SAM has to be guessed. The minutes columns from 5000
--    stay for the screen; Ask reads pieces only.
--      free = pieces_per_day x working days left in the period - pieces due in it
--    Working days: the unit's days of the week (1 = Monday … 7 = Sunday, so 6 is
--    Monday–Saturday), less the dates in public.holidays.
--
-- 2. One SECURITY DEFINER read function per Ask tool. The tools used the session
--    client, and an order's RLS (has_order_access) admits only the unit in the
--    topbar switcher, so "how many orders in Unit 2?" was unanswerable from
--    Head Office. Each function:
--      * resolves the units through ask__units(): only units the caller is
--        allocated to (has_location_access: user_access_locations or
--        all_locations; Super Admin = every unit). A unit asked for and NOT
--        allocated is REFUSED with a sentence (42501), never silently dropped.
--        No unit given = the caller's allocated units — never "every unit"
--        (AGENTS.md "A SECURITY DEFINER report reads past RLS": a NULL never
--        widens past the allocation);
--      * requires orders:view;
--      * returns totals and short lists only (lists capped at 25, late steps 50);
--      * set search_path = public; executable by authenticated only.
--    The RE No is sales_orders.order_number (never the GOA- code), and the
--    status reads sales_orders.status for in production / shipped.
-- ============================================================================

-- ── 1. capacity in pieces ───────────────────────────────────────────────────
alter table public.unit_capacity
  add column if not exists pieces_per_day integer not null default 0 check (pieces_per_day >= 0),
  add column if not exists working_days_per_week smallint not null default 6 check (working_days_per_week between 1 and 7);

comment on column public.unit_capacity.pieces_per_day is
  'Finished pieces the unit sews in one working day. Read by Ask GarmentS (free capacity).';
comment on column public.unit_capacity.working_days_per_week is
  'Working days a week, counted from Monday: 6 = Monday–Saturday. Holidays come off as well.';

-- ── 2a. helpers (not callable by any client) ────────────────────────────────

-- Signed in + orders:view + the units, resolved and checked. Raises with a sentence.
create or replace function public.ask__units(p_units text[])
returns uuid[]
language plpgsql stable security definer set search_path = public
as $$
declare
  uid    uuid := auth.uid();
  t      text;
  lid    uuid;
  ids    uuid[] := '{}';
  denied text[] := '{}';
begin
  if uid is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if not public.has_permission('orders', 'view', uid) then
    raise exception 'You do not have permission to view orders.' using errcode = '42501';
  end if;

  if p_units is not null then
    foreach t in array p_units loop
      continue when t is null or btrim(t) = '';
      select l.id into lid from public.locations l
       where upper(l.code) = upper(btrim(t)) or upper(l.name) = upper(btrim(t))
       limit 1;
      if lid is null then
        raise exception 'There is no unit called "%".', btrim(t) using errcode = '22023';
      end if;
      if public.has_location_access(lid, uid) then
        if not lid = any (ids) then ids := ids || lid; end if;
      else
        denied := denied || btrim(t);
      end if;
    end loop;
    if cardinality(denied) > 0 then
      raise exception 'You are not allocated to unit %, so it cannot be shown. An administrator can allocate it under Users & Access.',
        array_to_string(denied, ', ') using errcode = '42501';
    end if;
  end if;

  if cardinality(ids) = 0 then
    select coalesce(array_agg(l.id order by l.code), '{}') into ids
      from public.locations l
     where l.is_active and public.has_location_access(l.id, uid);
    if cardinality(ids) = 0 then
      raise exception 'You are not allocated to any unit.' using errcode = '42501';
    end if;
  end if;
  return ids;
end $$;

-- The operator's word for an order's state, from both tables.
create or replace function public.ask__order_status(p_is_draft boolean, p_re_status text, p_so_status text)
returns text
language sql immutable set search_path = public
as $$
  select case
    when p_is_draft                   then 'draft'
    when p_so_status = 'cancelled'    then 'cancelled'
    when p_so_status = 'closed'       then 'closed'
    when p_so_status = 'shipped'      then 'shipped'
    when p_so_status = 'in_production' then 'in production'
    when p_re_status = 'amending'     then 'amending'
    when p_re_status = 'approved'     then 'approved'
    else 'open'
  end
$$;

-- One row per order in the given units: the fields every tool answers from.
create or replace function public.ask__orders(p_unit_ids uuid[])
returns table (
  amendment_id uuid, unit_id uuid, unit_code text, unit_name text,
  re_no text, buyer_po text, customer text, status text, is_draft boolean,
  order_date date, delivery_date date, pieces bigint, gross_value numeric, currency text, season text
)
language sql stable security definer set search_path = public
as $$
  select a.id, so.location_id, l.code, l.name,
         so.order_number, a.po_no, c.name,
         public.ask__order_status(a.is_draft, a.re_status, so.status), a.is_draft,
         so.order_date, a.delivery_date,
         coalesce((select sum(s.po_qty) from public.garment_order_amendment_styles s where s.amendment_id = a.id), 0)::bigint,
         a.gross_value, a.currency_code, a.season
    from public.garment_order_amendments a
    join public.sales_orders so on so.id = a.sales_order_id
    join public.locations l on l.id = so.location_id
    left join public.customers c on c.id = a.customer_id
   where so.location_id = any (p_unit_ids)
$$;

-- Working days in [from, to] for a unit working the first `per_week` days of the week.
create or replace function public.ask__working_days(p_from date, p_to date, p_per_week int)
returns int
language sql stable security definer set search_path = public
as $$
  select count(*)::int
    from generate_series(p_from, p_to, interval '1 day') g(d)
   where extract(isodow from g.d) <= p_per_week
     and not exists (
       select 1 from public.holidays h
        where h.holiday_date = g.d::date
           or (h.is_date_range and g.d::date between h.holiday_date and coalesce(h.end_date, h.holiday_date)))
$$;

-- Status words as an operator types them ("in_production", "In Production").
create or replace function public.ask__status_word(p text)
returns text language sql immutable set search_path = public
as $$ select nullif(lower(replace(btrim(coalesce(p, '')), '_', ' ')), '') $$;

-- A search word made safe for ILIKE.
create or replace function public.ask__like(p text)
returns text language sql immutable set search_path = public
as $$ select nullif(regexp_replace(btrim(coalesce(p, '')), '[%_\\]', '', 'g'), '') $$;

-- ── 2b. the tools ───────────────────────────────────────────────────────────

-- find_orders: by RE No, buyer PO or customer; filters; total + first `limit`.
create or replace function public.ask_find_orders(
  p_units text[] default null, p_query text default null, p_status text default null,
  p_delivery_from date default null, p_delivery_to date default null, p_limit int default 10)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  ids uuid[] := public.ask__units(p_units);
  q   text := public.ask__like(p_query);
  st  text := public.ask__status_word(p_status);
  lim int  := least(greatest(coalesce(p_limit, 10), 1), 25);
begin
  return (
    with m as (
      select o.* from public.ask__orders(ids) o
       where (q is null or o.re_no ilike '%' || q || '%' or o.buyer_po ilike '%' || q || '%' or o.customer ilike '%' || q || '%')
         and (st is null or o.status = st)
         and (p_delivery_from is null or o.delivery_date >= p_delivery_from)
         and (p_delivery_to is null or o.delivery_date <= p_delivery_to))
    select jsonb_build_object(
      'total', (select count(*) from m),
      'shown', (select least(count(*), lim) from m),
      'orders', coalesce((
        select jsonb_agg(jsonb_build_object(
                 're_no', x.re_no, 'buyer_po', x.buyer_po, 'customer', x.customer, 'unit', x.unit_code,
                 'status', x.status, 'order_date', x.order_date, 'delivery_date', x.delivery_date,
                 'pieces', x.pieces, 'gross_value', x.gross_value, 'currency', x.currency, 'season', x.season)
               order by x.delivery_date nulls last, x.re_no)
          from (select * from m order by delivery_date nulls last, re_no limit lim) x), '[]'::jsonb))
  );
end $$;

-- get_order: one order by RE No (or buyer PO, which is how a draft is found).
create or replace function public.ask_get_order(p_re_no text)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  ids  uuid[];
  t    text := nullif(btrim(coalesce(p_re_no, '')), '');
  o    record;
  unit text;
begin
  perform public.ask__units(null);            -- signed in + orders:view
  if t is null then return null; end if;
  select a.id, so.location_id into o
    from public.garment_order_amendments a
    join public.sales_orders so on so.id = a.sales_order_id
   where upper(so.order_number) = upper(t) or upper(a.po_no) = upper(t)
   order by (upper(so.order_number) = upper(t)) desc nulls last
   limit 1;
  if not found then return null; end if;
  if not public.has_location_access(o.location_id, auth.uid()) then
    select coalesce(l.code, l.name) into unit from public.locations l where l.id = o.location_id;
    raise exception 'That order belongs to unit %, which you are not allocated to.', unit using errcode = '42501';
  end if;
  ids := array[o.location_id];
  return (
    select jsonb_build_object(
      're_no', h.re_no, 'buyer_po', h.buyer_po, 'customer', h.customer, 'unit', h.unit_code,
      'status', h.status, 'order_date', h.order_date, 'delivery_date', h.delivery_date,
      'gross_value', h.gross_value, 'currency', h.currency, 'season', h.season,
      'total_pieces', h.pieces,
      'styles', coalesce((
        select jsonb_agg(jsonb_build_object('style_ref', s.style_ref_no, 'description', coalesce(s.style_description, s.description),
                                            'pieces', s.po_qty, 'article_no', s.article_no) order by s.sno)
          from public.garment_order_amendment_styles s where s.amendment_id = h.amendment_id), '[]'::jsonb),
      'tna', coalesce((
        select jsonb_agg(jsonb_build_object('activity', act.name, 'target_date', t2.target_date, 'actual_date', t2.actual_date,
                                            'status', t2.status,
                                            'days_late', case when t2.actual_date is null and t2.target_date < current_date
                                                              then current_date - t2.target_date end) order by t2.sno)
          from public.garment_order_amendment_ta_activities t2
          left join public.ta_activities act on act.id = t2.activity_id
         where t2.amendment_id = h.amendment_id), '[]'::jsonb),
      'late_steps', (select count(*) from public.garment_order_amendment_ta_activities t3
                      where t3.amendment_id = h.amendment_id and t3.actual_date is null and t3.target_date < current_date))
      from public.ask__orders(ids) h where h.amendment_id = o.id);
end $$;

-- count_orders: how many, split by unit and by status.
create or replace function public.ask_count_orders(
  p_units text[] default null, p_status text default null,
  p_delivery_from date default null, p_delivery_to date default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  ids uuid[] := public.ask__units(p_units);
  st  text := public.ask__status_word(p_status);
begin
  return (
    with m as (
      select o.* from public.ask__orders(ids) o
       where (st is null or o.status = st)
         and (p_delivery_from is null or o.delivery_date >= p_delivery_from)
         and (p_delivery_to is null or o.delivery_date <= p_delivery_to))
    select jsonb_build_object(
      'total', (select count(*) from m),
      'pieces', (select coalesce(sum(pieces), 0) from m),
      'by_unit', coalesce((select jsonb_agg(jsonb_build_object('unit', u.code, 'unit_name', u.name,
                                   'orders', (select count(*) from m where m.unit_id = u.id),
                                   'pieces', (select coalesce(sum(pieces), 0) from m where m.unit_id = u.id)) order by u.code)
                             from public.locations u where u.id = any (ids)), '[]'::jsonb),
      'by_status', coalesce((select jsonb_object_agg(s.status, s.n) from (select status, count(*) n from m group by status) s), '{}'::jsonb))
  );
end $$;

-- pieces_by_month: pieces due by delivery month. Drafts and cancelled orders are not due.
create or replace function public.ask_pieces_by_month(
  p_units text[] default null, p_from date default null, p_months int default 6)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  ids uuid[] := public.ask__units(p_units);
  m0  date := date_trunc('month', coalesce(p_from, current_date))::date;
  n   int  := least(greatest(coalesce(p_months, 6), 1), 24);
begin
  return (
    with mon as (select (m0 + make_interval(months => g))::date m from generate_series(0, n - 1) g),
    o as (select * from public.ask__orders(ids) x where not x.is_draft and x.status <> 'cancelled'),
    rows as (
      select mon.m, count(o.amendment_id) orders, coalesce(sum(o.pieces), 0) pieces
        from mon left join o on date_trunc('month', o.delivery_date) = mon.m
       group by mon.m)
    select jsonb_build_object(
      'units', (select jsonb_agg(coalesce(l.code, l.name) order by l.code) from public.locations l where l.id = any (ids)),
      'total_pieces', (select sum(pieces) from rows),
      'months', (select jsonb_agg(jsonb_build_object('month', to_char(r.m, 'YYYY-MM'), 'orders', r.orders, 'pieces', r.pieces,
                    'by_unit', (select coalesce(jsonb_object_agg(z.unit_code, z.p), '{}'::jsonb)
                                  from (select unit_code, sum(pieces) p from o where date_trunc('month', o.delivery_date) = r.m group by unit_code) z))
                  order by r.m) from rows r))
  );
end $$;

-- free_capacity: pieces/day x working days in the period - pieces due in it.
create or replace function public.ask_free_capacity(
  p_units text[] default null, p_from date default null, p_to date default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  ids uuid[] := public.ask__units(p_units);
  f   date := coalesce(p_from, current_date);
  t   date := coalesce(p_to, (date_trunc('month', coalesce(p_from, current_date)) + interval '1 month - 1 day')::date);
begin
  if t < f then raise exception 'The period ends before it starts.' using errcode = '22023'; end if;
  if t - f > 366 then raise exception 'Ask for a period of a year or less.' using errcode = '22023'; end if;
  return (
    with capx as (
      select l.id, l.code, l.name, uc.pieces_per_day ppd, uc.working_days_per_week::int wdw, uc.effective_from eff
        from public.locations l
        left join lateral (
          select c.pieces_per_day, c.working_days_per_week, c.effective_from
            from public.unit_capacity c
           where c.location_id = l.id and c.is_active and c.effective_from <= f
           order by c.effective_from desc limit 1) uc on true
       where l.id = any (ids)),
    due as (
      select o.unit_id, count(*) orders, sum(o.pieces) pieces
        from public.ask__orders(ids) o
       where not o.is_draft and o.status not in ('shipped', 'closed', 'cancelled')
         and o.delivery_date between f and t
       group by o.unit_id),
    u as (
      select capx.*, coalesce(d.orders, 0) orders_due, coalesce(d.pieces, 0) pieces_due,
             case when ppd is null then null else public.ask__working_days(f, t, wdw) end wd
        from capx left join due d on d.unit_id = capx.id)
    select jsonb_build_object(
      'from', f, 'to', t,
      'rule', 'free = pieces per day x working days in the period - pieces due in the period',
      'units', jsonb_agg(jsonb_build_object(
        'unit', u.code, 'unit_name', u.name,
        'capacity_entered', u.ppd is not null,
        'pieces_per_day', u.ppd, 'working_days_per_week', u.wdw, 'capacity_from', u.eff,
        'working_days', u.wd, 'capacity_pieces', u.ppd * u.wd,
        'orders_due', u.orders_due, 'pieces_due', u.pieces_due,
        'free_pieces', u.ppd * u.wd - u.pieces_due) order by u.code))
    from u
  );
end $$;

-- late_ta_steps: T&A steps past their target with no actual date, across orders.
create or replace function public.ask_late_ta_steps(
  p_units text[] default null, p_limit int default 50, p_as_of date default null)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  ids uuid[] := public.ask__units(p_units);
  lim int  := least(greatest(coalesce(p_limit, 50), 1), 50);
  d   date := coalesce(p_as_of, current_date);
begin
  return (
    with s as (
      select o.re_no, o.buyer_po, o.customer, o.unit_code, o.status order_status, o.delivery_date,
             act.name activity, t.target_date, t.status step_status, d - t.target_date days_late, o.amendment_id
        from public.ask__orders(ids) o
        join public.garment_order_amendment_ta_activities t on t.amendment_id = o.amendment_id
        left join public.ta_activities act on act.id = t.activity_id
       where not o.is_draft and o.status not in ('shipped', 'closed', 'cancelled')
         and t.actual_date is null and t.target_date < d)
    select jsonb_build_object(
      'as_of', d,
      'total_steps', (select count(*) from s),
      'orders', (select count(distinct amendment_id) from s),
      'by_unit', (select coalesce(jsonb_object_agg(z.unit_code, z.n), '{}'::jsonb) from (select unit_code, count(*) n from s group by unit_code) z),
      'shown', (select least(count(*), lim) from s),
      'steps', coalesce((select jsonb_agg(jsonb_build_object(
                  're_no', x.re_no, 'customer', x.customer, 'unit', x.unit_code, 'activity', x.activity,
                  'target_date', x.target_date, 'days_late', x.days_late, 'step_status', x.step_status,
                  'order_status', x.order_status, 'delivery_date', x.delivery_date)
                order by x.days_late desc, x.re_no, x.activity)
         from (select * from s order by days_late desc, re_no, activity limit lim) x), '[]'::jsonb))
  );
end $$;

-- ── 3. grants: helpers to nobody, tools to signed-in users only ──────────────
revoke all on function public.ask__units(text[]) from public, anon, authenticated;
revoke all on function public.ask__order_status(boolean, text, text) from public, anon, authenticated;
revoke all on function public.ask__orders(uuid[]) from public, anon, authenticated;
revoke all on function public.ask__working_days(date, date, int) from public, anon, authenticated;
revoke all on function public.ask__status_word(text) from public, anon, authenticated;
revoke all on function public.ask__like(text) from public, anon, authenticated;

revoke all on function public.ask_find_orders(text[], text, text, date, date, int) from public, anon;
revoke all on function public.ask_get_order(text) from public, anon;
revoke all on function public.ask_count_orders(text[], text, date, date) from public, anon;
revoke all on function public.ask_pieces_by_month(text[], date, int) from public, anon;
revoke all on function public.ask_free_capacity(text[], date, date) from public, anon;
revoke all on function public.ask_late_ta_steps(text[], int, date) from public, anon;
grant execute on function public.ask_find_orders(text[], text, text, date, date, int) to authenticated;
grant execute on function public.ask_get_order(text) to authenticated;
grant execute on function public.ask_count_orders(text[], text, date, date) to authenticated;
grant execute on function public.ask_pieces_by_month(text[], date, int) to authenticated;
grant execute on function public.ask_free_capacity(text[], date, date) to authenticated;
grant execute on function public.ask_late_ta_steps(text[], int, date) to authenticated;

notify pgrst, 'reload schema';
