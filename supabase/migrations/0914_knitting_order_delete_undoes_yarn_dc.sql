-- 0914 — DELETING A KNITTING ORDER UNDOES ITS YARN DC (user 2026-11-20, screenshot 4271:
-- "allow to delete this order" on KO/26-27/0001, In Knitting, 1,000 kg yarn out).
--
-- RELAXES ONE STEP OF 0873's STRICT REVERSE DELETE, DELIBERATELY. Before this, a Knitting
-- Order whose yarn DC was out refused Delete and said "undo it first" — the Undo DC button
-- inside the order (0841). The user chose (asked 2026-11-20, option "Delete undoes yarn DC")
-- to let Delete do that step itself. Everything else in the LIFO chain is unchanged:
--   * a Fabric Receipt, a yarn return, or yarn returned / moved / written off still BLOCKS
--     and is named, exactly as 0873 / 0878 word it;
--   * a closed order still has to be reopened first.
--
-- HOW: each sent DC goes through `knitting_dc_undo` — the same function the Undo DC button
-- calls — so the yarn goes back to the bin it came from by ONE rule, never a second copy of
-- it. That function refuses on its own if any yarn from the DC was received, returned,
-- moved at the knitter or is no longer all there, and its sentence reaches the operator.
--
-- A DC SHARED WITH ANOTHER ORDER (0832: one DC may carry several KOs of one knitter) is
-- checked BEFORE anything is undone: undoing it would pull the other order's yarn back too.
-- That case still says "cancel this order instead", as 0849 did.
--
-- Started from the LIVE body of knitting_order_delete (= 0878), per the knitting-hub rule.

create or replace function public.knitting_order_delete(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o record;
  v_dcs uuid[];
  v_sent uuid[];
  v_dc uuid;
  v_codes text;
begin
  if not public.has_permission('stores', 'delete') then
    raise exception 'You do not have permission to delete a knitting order' using errcode = '42501';
  end if;
  select * into o from public.process_orders where id = p_order_id for update;
  if not found or o.process_type <> 'knitting' then
    raise exception 'Knitting order not found' using errcode = 'P0002';
  end if;
  if not public.is_current_location(o.location_id) then
    raise exception 'A knitting order is deleted in its own unit — switch unit in the top bar' using errcode = '42501';
  end if;

  if o.status in ('closed', 'received') or coalesce(o.close_pending, false) then
    raise exception 'Cannot delete Knitting Order %. It is closed — reopen it, delete its receipts and undo its yarn DCs first',
      coalesce(o.code, '') using errcode = 'P0001';
  end if;
  -- 0878: the client's sentence, naming the latest Fabric Receipt (PRC).
  select coalesce(k.code, 'a receipt') into v_codes
    from public.knitting_receipts k
   where k.process_order_id = o.id and k.kind = 'fabric'
   order by k.created_at desc
   limit 1;
  if v_codes is not null then
    raise exception 'Cannot delete Knitting Order %. Fabric Receipt % is already linked. Delete the Fabric Receipt first under Reverse Delete rules.',
      coalesce(o.code, ''), v_codes using errcode = 'P0001';
  end if;
  -- Any other receipt kind (a yarn return) still blocks, as in 0873.
  select string_agg(coalesce(k.code, 'a receipt'), ', ' order by k.created_at desc) into v_codes
    from public.knitting_receipts k where k.process_order_id = o.id;
  if v_codes is not null then
    raise exception 'Cannot delete Knitting Order %. Yarn returns exist (%) — delete them first',
      coalesce(o.code, ''), v_codes using errcode = 'P0001';
  end if;
  if exists (select 1 from public.knitting_receipt_yarns where process_order_id = o.id) then
    raise exception 'Cannot delete Knitting Order %. Yarn on it was returned, moved or written off — reverse that first',
      coalesce(o.code, '') using errcode = 'P0001';
  end if;

  -- Every DC that carries this order's yarn, sent or not.
  select array_agg(distinct x.delivery_challan_id) into v_dcs
    from public.dc_line_items x join public.process_order_lines pol on pol.id = x.process_order_line_id
   where pol.process_order_id = o.id;

  if v_dcs is not null then
    -- A shared DC is refused BEFORE anything is undone (see the header).
    if exists (select 1 from public.dc_line_items x
                where x.delivery_challan_id = any (v_dcs)
                  and (x.process_order_line_id is null
                       or x.process_order_line_id not in (select id from public.process_order_lines where process_order_id = o.id))) then
      raise exception 'A DC on % also carries another knitting order''s yarn — cancel this order instead', coalesce(o.code, 'this order')
        using errcode = 'P0001';
    end if;

    -- 0914: the yarn DCs still out are UNDONE here, through the Undo DC button's own function.
    select array_agg(d.id order by d.created_at desc) into v_sent
      from public.delivery_challans d
     where d.id = any (v_dcs) and d.status not in ('draft', 'cancelled');
    if v_sent is not null then
      foreach v_dc in array v_sent loop
        perform public.knitting_dc_undo(v_dc);
      end loop;
    end if;

    delete from public.delivery_challans where id = any (v_dcs);
  end if;
  delete from public.process_orders where id = o.id;
  return o.code;
end;
$function$;

revoke all on function public.knitting_order_delete(uuid) from public, anon;
grant execute on function public.knitting_order_delete(uuid) to authenticated;
