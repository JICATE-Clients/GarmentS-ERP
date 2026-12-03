-- ============================================================================
-- GarmentS ERP — remove the DEMO dataset (supabase/seed/garments-demo.sql)
-- ============================================================================
-- Deletes every row the demo created and nothing else. Safety rests on the ids:
-- demo rows carry decade00-0000-4000-8000-…, which gen_random_uuid() never
-- produces, so a real record cannot match.
--
-- Rows the TRIGGERS made for demo orders go too: record_audit rows about demo
-- records; work-flow and order-channel rows cascade from sales_orders.
--
-- The order lock refuses deleting lines of an APPROVED order, so approved demo
-- orders are first set back to open — through the lock's own allowed columns,
-- never by disabling it.
--
-- The RE No counters are put back to the highest number still in use (0 when
-- no real order exists), so the first real order is not numbered after the demo.
-- The GOA code sequence is not rewound (gaps are allowed, 0395).
--
-- Run as ONE transaction (the Management API does; in psql use -1).
-- ============================================================================

update public.garment_order_amendments
   set re_status = 'open', re_status_at = null, approval_status = 'pending', approved_at = null
 where id::text like 'decade00-%' and re_status <> 'open';

delete from public.garment_order_amendment_ta_activities where id::text like 'decade00-%';
delete from public.garment_order_amendment_styles        where id::text like 'decade00-%';
delete from public.garment_order_amendments              where id::text like 'decade00-%';
delete from public.sales_orders                          where id::text like 'decade00-%';

-- ── the sample half ────────────────────────────────────────────────────────
-- A buyer-approved costing locks its sample (sample_is_approved, 0725), and the
-- lock refuses deleting the sample's styles. Deleting the COSTINGS first lifts
-- it the way the data says, without touching the trigger. Their child rows
-- (pieces, fabrics, weights, trims, quotes) cascade; the order styles that
-- pointed at them are already gone above.
delete from public.cost_sheets      where id::text like 'decade00-%';
delete from public.opportunities    where id::text like 'decade00-%';  -- styles, sizes, coordinates, structures cascade
delete from public.items            where id::text like 'decade00-%';
delete from public.staff            where id::text like 'decade00-%';
delete from public.designations     where id::text like 'decade00-%';

delete from public.record_audit                          where record_id::text like 'decade00-%';

update public.sales_order_no_counters c
   set last_no = public.sales_order_serial_in_use(c.location_id, c.fy)
 where c.last_no > public.sales_order_serial_in_use(c.location_id, c.fy);
-- A counter at 0 with no floor numbers exactly as no row at all (next_sales_order_serial
-- coalesces both to 0), so the rows the demo caused for HO and U3 go.
delete from public.sales_order_no_counters where last_no = 0 and floor_no = 0;

delete from public.unit_capacity    where id::text like 'decade00-%';
delete from public.categories       where id::text like 'decade00-%';
delete from public.size_group_sizes where id::text like 'decade00-%';
delete from public.size_groups      where id::text like 'decade00-%';
delete from public.compositions     where id::text like 'decade00-%';
delete from public.components       where id::text like 'decade00-%';
delete from public.commodities      where id::text like 'decade00-%';
delete from public.config_lookups   where id::text like 'decade00-%';
delete from public.master_vendors   where id::text like 'decade00-%';
delete from public.consignees       where id::text like 'decade00-%';  -- garments-demo-po.sql
delete from public.garment_rejection_rules where id::text like 'decade00-%';  -- its lines cascade
delete from public.customers        where id::text like 'decade00-%';
delete from public.countries        where id::text like 'decade00-%';
