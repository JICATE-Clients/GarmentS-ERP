-- 0918 — Order Budget: GENERAL (unassigned) stock on hand per item, for the budget's purchase lines.
--
-- Client 2026-11-20, "No. 28 Budgeting needs & stock deduction": the budget ignored stock already in
-- the store that belongs to no order. This answers "how much of these items is free" so the budget
-- screen can show Free stock and Net to order (= Reqd − free stock, never below 0) beside each
-- Yarn / Fabric / Accessories Purchases line. The allocation across lines (no double counting) is in
-- lib/orders/budget/free-stock.ts; NOTHING here changes a stored budget figure.
--
-- "General" is 0802's owner: a ledger row with garment_order_id NULL and iwo_id NULL. On hand is the
-- FIFO layer balance (`report_stock_layers__all_units`, 0793) as of today, in the CURRENT unit only
-- (Locations: allocated units only — a SECURITY DEFINER read takes its unit from
-- current_location(), never from a parameter; no unit → no rows). Stock in a rejection, processing or
-- transit store is not free to use and is left out — the same buckets the Stock Statement reports
-- as rejected / replacement / processing / transit rather than accepted.
--
-- Gated on orders:view (who opens a budget), NOT reports:view, which a merchandiser may not hold.
-- Returns quantities only — no rate or value, so it reveals nothing the Stock Statement Value
-- screen grant protects.

create or replace function public.budget_free_stock(p_item_ids uuid[])
returns table(item_id uuid, uom_id uuid, qty numeric)
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not public.has_permission('orders', 'view') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if public.current_location() is null or coalesce(cardinality(p_item_ids), 0) = 0 then
    return;
  end if;
  return query
    select sl.item_id, coalesce(sl.uom_id, it.uom_id), sum(lay.qty_on_hand)::numeric
      from public.report_stock_layers__all_units(current_date, public.current_location()) lay
      join public.stock_ledger sl on sl.id = lay.ledger_id
      join public.stores st on st.id = sl.store_id
      left join public.items it on it.id = sl.item_id
     where sl.item_id = any(p_item_ids)
       and sl.garment_order_id is null
       and sl.iwo_id is null
       and st.store_type not in ('rejection', 'processing', 'transit')
       and lay.qty_on_hand > 0
     group by sl.item_id, coalesce(sl.uom_id, it.uom_id)
    having sum(lay.qty_on_hand) > 0;
end;
$$;

-- Function grants (STANDING): never anon, both grants in one statement.
revoke all on function public.budget_free_stock(uuid[]) from public, anon;
grant execute on function public.budget_free_stock(uuid[]) to authenticated;
