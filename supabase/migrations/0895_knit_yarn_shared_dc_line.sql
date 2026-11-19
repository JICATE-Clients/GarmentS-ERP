-- 0895 · KNITTING ORDER — ONE YARN DC LINE PER FABRIC, ACROSS ITS FINISHING DIAS
-- (client 2026-11-19, multi-dia cross-check: the KO program stays split by finishing dia for kg,
--  the yarn send is consolidated at fabric / yarn level.)
--
-- THE SHAPE. A fabric knitted at two finishing dias (30" and 32") is two knit fabric lines, and
-- each line keeps its own yarn rows (`process_order_knit_yarns`): blend %, allowance, required kg
-- and every used / returned / written-off record stay PER DIA, so per-dia loss still reads. What
-- changes is the ORDER LINE behind those rows: every row of one (KO, RE · fabric · width form,
-- yarn, by-vendor) now points at ONE `process_order_lines` row. That line is what a Job Work DC
-- line carries, so the DC prints one line per yarn per fabric, and `knitting_take_from_dc` — which
-- only ever draws by order line — pools the yarn across the dias without a change: a 30" receipt
-- that knits heavier simply uses yarn the 32" row was planned with.
--
-- THE LINE'S CAP IS THE GROUP'S. `process_order_lines.sent_qty` (the DC Cap) = the rows' typed caps
-- summed when any was typed, else whole bags over the rows' summed requirement. The sent floor is
-- checked against that sum (the per-row check it replaces refused a 30" row whose share was below
-- what the whole fabric had already sent).
--
-- NOTHING IS RE-POINTED THAT ALREADY CARRIES A DC. A KO saved before this and already sent on two
-- separate lines keeps them (a group of two lines still works: each draws from its own). Only a
-- line with no DC line on it is folded into its group's line, and then deleted.
--
-- Functions:
--   1. knitting_share_yarn_lines(order)   NEW — folds a KO's yarn rows onto one line per group,
--                                          sets each line's cap, checks the sent floor.
--   2. knitting_order_save (draft)        patched: calls 1 before returning.
--   3. knitting_order_save_issued         patched: per-row floor check moved to 1; a dia row whose
--                                          line is still held by a kept sibling may be removed; a
--                                          removed row's line is deleted only when nothing points
--                                          at it; calls 1 before returning.
--   4. knitting_set_dc_cap                full body: the cap is the LINE's — spread over its rows
--                                          pro rata by required kg.
--   5. knitting_close_write_off           full body: the loss on a shared line is recorded against
--                                          its rows PRO RATA BY REQUIRED KG (the stock and DC
--                                          shortage are still written once per DC line).
--   6. knitting_transfer_to_party         full body: the target KO's rows are walked once per
--                                          order line (two dia rows on one line reported the same
--                                          room twice and could over-send).
--
-- Checked and NOT changed (sharing-safe as they stand): knitting_take_from_dc (draws by line),
-- knitting_receipt_post (each dia line draws its own net × blend % from the line; returns by
-- knit_yarn_id through its line), knitting_transfer_at_knitter_core (from / to by line),
-- knitting_dc_undo (by DC, no yarn-row join), knitting_order_balance (sums the order's DC lines,
-- no yarn-row join), knit_line_owner (limit 1; one group is one RE), process_dc_dispatch (joins
-- receipt yarns → rows, one row each). Peer migrations 0882 / 0883 / 0884 are not touched.

-- ---------------------------------------------------------------------------
-- 1. knitting_share_yarn_lines — NEW
-- ---------------------------------------------------------------------------
create or replace function public.knitting_share_yarn_lines(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  g       record;
  l       record;
  v_canon uuid;
  v_free  uuid[];
  v_cap   numeric;
  v_sent  numeric;
begin
  -- ONE LINE PER GROUP: rows of the same RE · fabric · width form · yarn · by-vendor.
  for g in
    select kf.sales_order_id, kf.fabric_item_id, kf.width_form, ky.yarn_item_id, ky.by_vendor
      from public.process_order_knit_yarns ky
      join public.process_order_knit_fabrics kf on kf.id = ky.knit_fabric_id
     where kf.process_order_id = p_order_id and ky.process_order_line_id is not null
     group by kf.sales_order_id, kf.fabric_item_id, kf.width_form, ky.yarn_item_id, ky.by_vendor
    having count(distinct ky.process_order_line_id) > 1
  loop
    -- The group's line: one that already carries a DC, else the first dia's.
    select ky.process_order_line_id into v_canon
      from public.process_order_knit_yarns ky
      join public.process_order_knit_fabrics kf on kf.id = ky.knit_fabric_id
     where kf.process_order_id = p_order_id
       and kf.sales_order_id is not distinct from g.sales_order_id
       and kf.fabric_item_id = g.fabric_item_id
       and kf.width_form is not distinct from g.width_form
       and ky.yarn_item_id = g.yarn_item_id
       and ky.by_vendor is not distinct from g.by_vendor
       and ky.process_order_line_id is not null
     order by (exists (select 1 from public.dc_line_items x where x.process_order_line_id = ky.process_order_line_id)) desc,
              kf.sno, ky.sno
     limit 1;

    -- Lines of the group with nothing sent on them fold into it.
    select coalesce(array_agg(distinct ky.process_order_line_id), '{}') into v_free
      from public.process_order_knit_yarns ky
      join public.process_order_knit_fabrics kf on kf.id = ky.knit_fabric_id
     where kf.process_order_id = p_order_id
       and kf.sales_order_id is not distinct from g.sales_order_id
       and kf.fabric_item_id = g.fabric_item_id
       and kf.width_form is not distinct from g.width_form
       and ky.yarn_item_id = g.yarn_item_id
       and ky.by_vendor is not distinct from g.by_vendor
       and ky.process_order_line_id is not null
       and ky.process_order_line_id <> v_canon
       and not exists (select 1 from public.dc_line_items x where x.process_order_line_id = ky.process_order_line_id);
    continue when cardinality(v_free) = 0;

    update public.process_order_knit_yarns set process_order_line_id = v_canon
     where process_order_line_id = any (v_free);
    delete from public.process_order_lines pl
     where pl.id = any (v_free)
       and not exists (select 1 from public.process_order_knit_yarns k where k.process_order_line_id = pl.id)
       and not exists (select 1 from public.dc_line_items x where x.process_order_line_id = pl.id);
  end loop;

  -- EACH LINE'S CAP: typed caps summed when any row has one, else whole bags over the summed need.
  for l in
    select ky.process_order_line_id as pol,
           bool_and(ky.by_vendor) as all_own,
           bool_or(ky.dc_cap_override_kg is not null and not ky.by_vendor) as any_typed,
           sum(case when ky.by_vendor then 0
                    else coalesce(ky.dc_cap_override_kg,
                                  case when ky.bag_weight_kg > 0 then ceil(ky.required_kg / ky.bag_weight_kg) * ky.bag_weight_kg
                                       else ky.required_kg end) end) as typed_kg,
           sum(case when ky.by_vendor then 0 else ky.required_kg end) as req_kg,
           max(ky.bag_weight_kg) filter (where not ky.by_vendor) as bag,
           min(yi.name) as yarn_name,
           min(fi.name) as fabric_name
      from public.process_order_knit_yarns ky
      join public.process_order_knit_fabrics kf on kf.id = ky.knit_fabric_id
      left join public.items yi on yi.id = ky.yarn_item_id
      left join public.items fi on fi.id = kf.fabric_item_id
     where kf.process_order_id = p_order_id and ky.process_order_line_id is not null
     group by ky.process_order_line_id
  loop
    v_cap := round(case when l.all_own then 0
                        when l.any_typed then l.typed_kg
                        when l.bag > 0 then ceil(l.req_kg / l.bag) * l.bag
                        else l.req_kg end, 3);
    select coalesce(sum(x.sent_qty), 0) into v_sent
      from public.dc_line_items x join public.delivery_challans d on d.id = x.delivery_challan_id
     where x.process_order_line_id = l.pol and d.status not in ('draft', 'cancelled');
    if v_cap < v_sent - 0.0005 then
      raise exception '% (%): % kg has already gone to the knitter — its Program Qty / DC Cap cannot go below that',
        coalesce(l.yarn_name, 'A yarn'), coalesce(l.fabric_name, 'a fabric'), round(v_sent, 3) using errcode = 'P0001';
    end if;
    update public.process_order_lines set sent_qty = v_cap where id = l.pol and sent_qty is distinct from v_cap;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. knitting_order_save (draft) — live body, patched
-- ---------------------------------------------------------------------------
do $$
declare
  v_def text := pg_get_functiondef('public.knitting_order_save(uuid,jsonb)'::regprocedure);
  r record;
begin
  if position('knitting_share_yarn_lines' in v_def) > 0 then
    return; -- already applied
  end if;
  for r in
    select * from (values
      (E'  return v_id;\nend;',
       E'  -- 0895: the dias of one fabric share one yarn line.\n  perform public.knitting_share_yarn_lines(v_id);\n  return v_id;\nend;')
    ) t(old_s, new_s)
  loop
    if (length(v_def) - length(replace(v_def, r.old_s, ''))) / length(r.old_s) <> 1 then
      raise exception '0895: knitting_order_save — anchor found % times, expected once: %',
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
  if position('knitting_share_yarn_lines' in v_def) > 0 then
    return; -- already applied
  end if;
  for r in
    select * from (values
      -- the sent floor is the LINE's, checked in knitting_share_yarn_lines against the group's cap
      (E'        if v_cap < v_sent - 0.0005 then\n          raise exception ''% (%): % kg has already gone to the knitter — its Program Qty / DC Cap cannot go below that'',\n            v_name, v_fname, round(v_sent, 3) using errcode = ''P0001'';\n        end if;\n',
       E'        -- 0895: the sent floor is checked per LINE (all dias of the fabric) in knitting_share_yarn_lines.\n'),
      -- a dia row may go while a kept sibling still holds its (sent) line
      (E'       or exists (select 1 from public.dc_line_items where process_order_line_id = ey.process_order_line_id) then',
       E'       or (exists (select 1 from public.dc_line_items where process_order_line_id = ey.process_order_line_id)\n           and not exists (select 1 from public.process_order_knit_yarns k\n                            where k.process_order_line_id = ey.process_order_line_id and k.id = any (v_keep_yarn))) then'),
      -- a removed row's line goes only when no row points at it any more
      (E'    delete from public.process_order_lines where id = any (v_lines);',
       E'    delete from public.process_order_lines pl where pl.id = any (v_lines)\n       and not exists (select 1 from public.process_order_knit_yarns k where k.process_order_line_id = pl.id);'),
      (E'  return p_id;\nend;',
       E'  -- 0895: the dias of one fabric share one yarn line.\n  perform public.knitting_share_yarn_lines(p_id);\n  return p_id;\nend;')
    ) t(old_s, new_s)
  loop
    if (length(v_def) - length(replace(v_def, r.old_s, ''))) / length(r.old_s) <> 1 then
      raise exception '0895: knitting_order_save_issued — anchor found % times, expected once: %',
        (length(v_def) - length(replace(v_def, r.old_s, ''))) / length(r.old_s), r.old_s;
    end if;
    v_def := replace(v_def, r.old_s, r.new_s);
  end loop;
  execute v_def;
end $$;

-- ---------------------------------------------------------------------------
-- 4. knitting_set_dc_cap — full body (live 0837), the cap is the LINE's
-- ---------------------------------------------------------------------------
create or replace function public.knitting_set_dc_cap(p_yarn uuid, p_kg numeric)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  y       record;
  o       record;
  r       record;
  v_kg    numeric := round(p_kg, 3);
  v_calc  numeric;
  v_cap   numeric;
  v_sent  numeric;
  v_req   numeric;   -- 0895
  v_bag   numeric;   -- 0895
  v_n     integer;   -- 0895
  v_i     integer := 0;
  v_left  numeric;
  v_share numeric;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to change a DC Cap' using errcode = '42501';
  end if;
  select py.*, pf.process_order_id, i.name as yarn_name into y
    from public.process_order_knit_yarns py
    join public.process_order_knit_fabrics pf on pf.id = py.knit_fabric_id
    join public.items i on i.id = py.yarn_item_id
   where py.id = p_yarn;
  if y.id is null then
    raise exception 'Yarn line not found' using errcode = 'P0002';
  end if;
  select * into o from public.process_orders where id = y.process_order_id for update;
  if o.process_type <> 'knitting' or not public.is_current_location(o.location_id) then
    raise exception 'That knitting order is not in your unit' using errcode = '42501';
  end if;
  if o.status not in ('draft', 'issued', 'in_process', 'partially_received') or o.close_pending then
    raise exception 'Knitting order % is %: its DC Cap can no longer change', coalesce(o.code, ''),
      case when o.close_pending then 'waiting for the MD to approve its close' else o.status end using errcode = 'P0001';
  end if;
  if v_kg is not null and v_kg <= 0 then
    raise exception 'The DC Cap must be more than 0 kg, or left blank' using errcode = 'P0001';
  end if;

  -- 0895: every row on this yarn's LINE (each finishing dia of the fabric) — the cap is theirs together.
  select coalesce(sum(required_kg), 0), max(bag_weight_kg), count(*) into v_req, v_bag, v_n
    from public.process_order_knit_yarns
   where (id = y.id or process_order_line_id = y.process_order_line_id) and not by_vendor;
  v_calc := case when v_bag > 0 then ceil(v_req / v_bag) * v_bag else v_req end;
  v_cap := coalesce(v_kg, v_calc);
  select coalesce(sum(x.sent_qty), 0) into v_sent
    from public.dc_line_items x join public.delivery_challans d on d.id = x.delivery_challan_id
   where x.process_order_line_id = y.process_order_line_id and d.status not in ('draft', 'cancelled');
  if v_cap < v_sent - 0.0005 then
    raise exception '%: % kg has already been sent — the DC Cap cannot go below it', y.yarn_name, round(v_sent, 3)
      using errcode = 'P0001';
  end if;

  if v_kg is null then
    update public.process_order_knit_yarns set dc_cap_override_kg = null
     where id = y.id or process_order_line_id = y.process_order_line_id;
  else
    -- 0895: the typed cap is spread over the line's rows pro rata by required kg; the last takes
    -- the rounding, so the rows always add back to exactly the cap typed.
    v_left := v_kg;
    for r in
      select py.id, py.required_kg
        from public.process_order_knit_yarns py
        join public.process_order_knit_fabrics pf on pf.id = py.knit_fabric_id
       where (py.id = y.id or py.process_order_line_id = y.process_order_line_id) and not py.by_vendor
       order by pf.sno, py.sno
    loop
      v_i := v_i + 1;
      v_share := case when v_i = v_n then v_left
                      when v_req > 0 then round(v_kg * r.required_kg / v_req, 3)
                      else 0 end;
      v_left := v_left - v_share;
      update public.process_order_knit_yarns set dc_cap_override_kg = case when v_share > 0 then v_share end where id = r.id;
    end loop;
  end if;
  update public.process_order_lines set sent_qty = v_cap where id = y.process_order_line_id;
  return v_cap;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. knitting_close_write_off — full body (live 0832), loss split by required kg
-- ---------------------------------------------------------------------------
-- PRO RATA BY REQUIRED KG, not "limit 1". The yarn on a shared line was pooled, so which dia
-- actually lost it is unknowable; charging all of it to the first dia would make one dia read
-- a large loss and its sibling none. Split by what each dia was planned to draw, the per-dia
-- loss % keeps the fabric's own loss rate on every dia. The stock ledger and the DC line's
-- shortage are still written ONCE per DC line — the old join wrote them N times.
create or replace function public.knitting_close_write_off(p_order_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o       record;
  l       record;
  r       record;
  v_proc  uuid;
  v_re    uuid;
  v_iwo   uuid;
  v_rem   numeric;
  v_lot   text;
  v_req   numeric;   -- 0895
  v_n     integer;   -- 0895
  v_i     integer;
  v_left  numeric;
  v_share numeric;
begin
  select * into o from public.process_orders where id = p_order_id for update;
  select id into v_proc from public.stores
   where location_id = o.location_id and store_type = 'processing' and is_active order by code limit 1;
  select x.garment_order_id, x.iwo_id into v_re, v_iwo from public.stock_owner_for('process_order', o.id, null) x;
  for l in
    select x.*
      from public.dc_line_items x
      join public.delivery_challans d on d.id = x.delivery_challan_id
     where x.process_order_line_id in (select id from public.process_order_lines where process_order_id = o.id) and d.status in ('issued', 'partially_returned')
     for update of x
  loop
    v_rem := round(l.sent_qty - coalesce(l.returned_qty, 0) - coalesce(l.shortage_qty, 0), 3);
    continue when v_rem <= 0.0005;
    v_lot := nullif(upper(btrim(coalesce(l.lot_no, ''))), '');
    select x.garment_order_id, x.iwo_id into v_re, v_iwo from public.knit_line_owner(l.process_order_line_id) x;
    update public.dc_line_items
       set shortage_qty = coalesce(shortage_qty, 0) + v_rem, shortage_reason = p_reason
     where id = l.id;
    insert into public.stock_ledger
      (store_id, bin_id, item_id, movement_type, quantity, txn_date, location_id, reference_type, reference_id,
       note, lot_no, garment_order_id, iwo_id)
    values (v_proc, null, l.item_id, 'adjust_out', v_rem, current_date, o.location_id, 'process_order', o.id,
            'Knitting loss written off at close of ' || coalesce(o.code, '') || ': ' || coalesce(p_reason, ''), v_lot, v_re, v_iwo);
    -- 0895: one written_off row per yarn row on the line, pro rata by required kg (the last takes the rounding).
    select coalesce(sum(required_kg), 0), count(*) into v_req, v_n
      from public.process_order_knit_yarns where process_order_line_id = l.process_order_line_id;
    v_i := 0;
    v_left := v_rem;
    for r in
      select py.id, py.required_kg
        from public.process_order_knit_yarns py
        join public.process_order_knit_fabrics pf on pf.id = py.knit_fabric_id
       where py.process_order_line_id = l.process_order_line_id
       order by pf.sno, py.sno
    loop
      v_i := v_i + 1;
      v_share := case when v_i = v_n then v_left
                      when v_req > 0 then round(v_rem * r.required_kg / v_req, 3)
                      else 0 end;
      v_left := v_left - v_share;
      continue when v_share <= 0.0005;
      insert into public.knitting_receipt_yarns (process_order_id, knit_yarn_id, yarn_item_id, dc_line_id, kind, qty_kg, lot_no, reason)
      values (o.id, r.id, l.item_id, l.id, 'written_off', v_share, v_lot, p_reason);
    end loop;
  end loop;
  perform public.knitting_refresh_dc_status(o.id);
  update public.process_orders
     set status = 'closed', close_pending = false, close_reason = p_reason
   where id = o.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. knitting_transfer_to_party — full body (live 0838), one pass per target LINE
-- ---------------------------------------------------------------------------
create or replace function public.knitting_transfer_to_party(p_from_yarn uuid, p_to_order uuid, p_kg numeric, p_note text)
returns uuid[]
language plpgsql
security definer
set search_path = public
as $$
declare
  fy     record;
  tor    record;
  t      record;
  v_left numeric := round(coalesce(p_kg, 0), 3);
  v_room numeric;
  v_take numeric;
  v_dcs  uuid[] := '{}';
  v_any  boolean := false;
begin
  if not public.has_permission('stores', 'edit') then
    raise exception 'You do not have permission to move yarn between knitting orders' using errcode = '42501';
  end if;
  if v_left <= 0 then
    raise exception 'Enter the kg to send to the other knitter' using errcode = 'P0001';
  end if;
  select py.id, py.yarn_item_id, pf.process_order_id, i.name as yarn_name into fy
    from public.process_order_knit_yarns py
    join public.process_order_knit_fabrics pf on pf.id = py.knit_fabric_id
    join public.items i on i.id = py.yarn_item_id
   where py.id = p_from_yarn;
  if fy.id is null then
    raise exception 'Yarn line not found' using errcode = 'P0002';
  end if;
  select id, code, process_type into tor from public.process_orders where id = p_to_order;
  if tor.id is null or tor.process_type <> 'knitting' then
    raise exception 'Pick the Knitting Order the yarn goes to' using errcode = 'P0001';
  end if;

  -- 0895: the dias of one fabric share one order line — walk each LINE once (its first row), or
  -- two rows on one line would each report the line's whole room and the yarn could over-send.
  for t in
    select q.id, q.process_order_line_id, q.room
      from (
        select distinct on (coalesce(py.process_order_line_id, py.id))
               py.id, py.process_order_line_id, pf.sno as fsno, py.sno as ysno,
               coalesce(l.sent_qty, 0) - coalesce((
                 select sum(x.sent_qty) from public.dc_line_items x
                   join public.delivery_challans d on d.id = x.delivery_challan_id
                  where x.process_order_line_id = py.process_order_line_id and d.status not in ('draft', 'cancelled')), 0) as room
          from public.process_order_knit_yarns py
          join public.process_order_knit_fabrics pf on pf.id = py.knit_fabric_id
          left join public.process_order_lines l on l.id = py.process_order_line_id
         where pf.process_order_id = tor.id and py.yarn_item_id = fy.yarn_item_id
         order by coalesce(py.process_order_line_id, py.id), pf.sno, py.sno
      ) q
     order by q.fsno, q.ysno
  loop
    v_any := true;
    exit when v_left <= 0.0005;
    v_room := round(greatest(t.room, 0), 3);
    continue when v_room <= 0.0005;
    v_take := least(v_room, v_left);
    v_dcs := v_dcs || public.knitting_transfer_at_knitter_core(fy.id, t.id, v_take, p_note, true);
    v_left := round(v_left - v_take, 3);
  end loop;

  if not v_any then
    raise exception '% is not on % — pick a Knitting Order that uses this yarn', fy.yarn_name, coalesce(tor.code, 'that order')
      using errcode = 'P0001';
  end if;
  if v_left > 0.0005 then
    raise exception '% on %: only % kg more can be sent to it', fy.yarn_name, coalesce(tor.code, ''),
      round(round(coalesce(p_kg, 0), 3) - v_left, 3) using errcode = 'P0001';
  end if;
  return v_dcs;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants — CREATE OR REPLACE keeps an existing ACL; restated so the file reads whole.
-- ---------------------------------------------------------------------------
revoke all on function public.knitting_share_yarn_lines(uuid) from public, anon, authenticated;
revoke all on function public.knitting_order_save(uuid, jsonb) from public, anon;
revoke all on function public.knitting_order_save_issued(uuid, jsonb) from public, anon;
revoke all on function public.knitting_set_dc_cap(uuid, numeric) from public, anon;
grant execute on function public.knitting_set_dc_cap(uuid, numeric) to authenticated;
revoke all on function public.knitting_close_write_off(uuid, text) from public, anon, authenticated;
revoke all on function public.knitting_transfer_to_party(uuid, uuid, numeric, text) from public, anon;
