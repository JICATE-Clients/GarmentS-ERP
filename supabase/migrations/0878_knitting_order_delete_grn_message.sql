-- 0878 · KNITTING ORDER DELETE — THE CLIENT'S OWN SENTENCE FOR A RECEIVED ORDER (client 2026-11-19).
--
-- Spec: "A Knitting Order can be deleted ONLY IF no Fabric Receipt (GRN) has been created against
-- it. Blocked at both API and DB. Error: 'Cannot delete Knitting Order [KO-NO]. Fabric Receipt
-- [GRN-NO] is already linked. Delete the Fabric Receipt first under Reverse Delete rules.'"
--
-- The rule itself was already in force — 0873 (strict LIFO) refuses a Knitting Order while any
-- knitting_receipts row points at it. Only the WORDING changes here. Body copied from the LIVE
-- function (pg_get_functiondef, 2026-11-19 = 0873); nothing else is touched.
--
--   * The Fabric Receipt the operator sees is knitting_receipts.code, kind = 'fabric' ("PRC-n").
--     The sentence names the LATEST one — under LIFO that is the one to delete first.
--   * A yarn return (kind = 'yarn_return', "KYR-n") is NOT a Fabric Receipt, so it is no longer
--     folded into the fabric sentence: it keeps a refusal of its own. The set of orders refused
--     is exactly 0873's — every knitting_receipts row still blocks.
--
-- "Releases yarn allocations and resets the RE requirement" needs no code: the order's knit
-- fabric and yarn requirement rows cascade with it, and the RE's To Program balance is computed
-- live from the non-cancelled orders' process_order_knit_fabrics (getKnitCandidates).

create or replace function public.knitting_order_delete(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  o record;
  v_dcs uuid[];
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
  select string_agg(distinct coalesce(d.code, 'a DC'), ', ') into v_codes
    from public.dc_line_items x
    join public.delivery_challans d on d.id = x.delivery_challan_id
    join public.process_order_lines pol on pol.id = x.process_order_line_id
   where pol.process_order_id = o.id and d.status not in ('draft', 'cancelled');
  if v_codes is not null then
    raise exception 'Cannot delete Knitting Order %. Yarn DC % is out to the knitter — undo it first',
      coalesce(o.code, ''), v_codes using errcode = 'P0001';
  end if;

  select array_agg(distinct x.delivery_challan_id) into v_dcs
    from public.dc_line_items x join public.process_order_lines pol on pol.id = x.process_order_line_id
   where pol.process_order_id = o.id;
  if v_dcs is not null then
    if exists (select 1 from public.dc_line_items x
                where x.delivery_challan_id = any (v_dcs)
                  and (x.process_order_line_id is null
                       or x.process_order_line_id not in (select id from public.process_order_lines where process_order_id = o.id))) then
      raise exception 'A DC on % also carries another knitting order''s yarn — cancel this order instead', coalesce(o.code, 'this order')
        using errcode = 'P0001';
    end if;
    delete from public.delivery_challans where id = any (v_dcs);
  end if;
  delete from public.process_orders where id = o.id;
  return o.code;
end;
$function$;

revoke all on function public.knitting_order_delete(uuid) from public, anon;
grant execute on function public.knitting_order_delete(uuid) to authenticated;
