-- ============================================================================
-- 5003 — drop the retired July planning tables (GarmentS only)
-- ============================================================================
-- Migrations 0368–0372 (July 2026 Planning rebuild) create 98 tables. On Raagam
-- (xcidbfgujrxginrgvbjw) 0368 failed on `config_lookups_kind_check` and, each
-- file being atomic, the chain never existed there: Raagam has only
-- excess_orders and excess_order_items, which 0328 created first (user,
-- verified read-only on Raagam 2026-12-03). On GarmentS the replay's override
-- for 0368 (decision F) let the chain run, adding 96 tables Raagam does not have.
-- This file removes exactly those 96. excess_orders and excess_order_items are
-- NOT dropped.
--
-- Also undone here, approved by the user after a read-only Raagam check
-- (2026-12-03): 0373_planning_purchase_flow_wiring, which never ran on Raagam
-- (0424 says so too) — its 3 columns go, and their FKs and indexes with them —
-- and the 77 lv_<planning table> helpers 0680 generated for these tables.
-- Every policy using an lv_ helper is on one of the 96 tables (checked in
-- pg_depend before applying), so the helpers are dropped after the tables and
-- WITHOUT cascade: anything unexpected still depending on one fails the file.
--
-- Every table is empty on GarmentS (fresh project, no data seeded).
-- Names are listed one by one on purpose: no wildcard, no dynamic SQL.
-- ============================================================================

drop table if exists public.fabric_boms cascade;
drop table if exists public.fabric_bom_dye_colors cascade;
drop table if exists public.fabric_bom_fabrics cascade;
drop table if exists public.fabric_bom_cloths cascade;
drop table if exists public.fabric_bom_components cascade;
drop table if exists public.fabric_bom_combos cascade;
drop table if exists public.garment_boms cascade;
drop table if exists public.garment_bom_processes cascade;
drop table if exists public.garment_bom_components cascade;
drop table if exists public.garment_bom_placements cascade;
drop table if exists public.material_boms cascade;
drop table if exists public.material_bom_fabrics cascade;
drop table if exists public.material_bom_cloths cascade;
drop table if exists public.material_bom_programs cascade;
drop table if exists public.material_bom_plans cascade;
drop table if exists public.material_bom_products cascade;
drop table if exists public.material_bom_process_sequences cascade;
drop table if exists public.material_bom_process_stages cascade;
drop table if exists public.accessory_boms cascade;
drop table if exists public.accessory_bom_items cascade;
drop table if exists public.accessory_bom_combinations cascade;
drop table if exists public.accessory_bom_consumptions cascade;
drop table if exists public.accessory_bom_consumption_sizes cascade;
drop table if exists public.accessory_bom_processes cascade;
drop table if exists public.accessory_bom_process_stages cascade;
drop table if exists public.bom_shortages cascade;
drop table if exists public.bom_shortage_items cascade;
drop table if exists public.bom_shortage_sizes cascade;
drop table if exists public.bom_transfers cascade;
drop table if exists public.bom_transfer_items cascade;
drop table if exists public.bom_transfer_sizes cascade;
drop table if exists public.budgets cascade;
drop table if exists public.budget_purchases cascade;
drop table if exists public.budget_purchase_size_rates cascade;
drop table if exists public.budget_processes cascade;
drop table if exists public.budget_process_items cascade;
drop table if exists public.budget_cmts cascade;
drop table if exists public.budget_cmt_operations cascade;
drop table if exists public.budget_cmt_operation_sizes cascade;
drop table if exists public.budget_other_entries cascade;
drop table if exists public.budget_other_entry_styles cascade;
drop table if exists public.budget_heads cascade;
drop table if exists public.budget_styles cascade;
drop table if exists public.garment_ppms cascade;
drop table if exists public.garment_ppm_packs cascade;
drop table if exists public.garment_ppm_quantities cascade;
drop table if exists public.garment_ppm_coordinates cascade;
drop table if exists public.garment_ppm_combos cascade;
drop table if exists public.garment_ppm_sizes cascade;
drop table if exists public.garment_ppm_fabrics cascade;
drop table if exists public.garment_ppm_fabric_sizes cascade;
drop table if exists public.garment_ppm_processes cascade;
drop table if exists public.garment_ppm_process_items cascade;
drop table if exists public.garment_ppm_accessories cascade;
drop table if exists public.garment_ppm_accessory_sizes cascade;
drop table if exists public.processing_ppms cascade;
drop table if exists public.processing_ppm_items cascade;
drop table if exists public.processing_ppm_sizes cascade;
drop table if exists public.processing_ppm_yarns cascade;
drop table if exists public.purchase_ppms cascade;
drop table if exists public.purchase_ppm_items cascade;
drop table if exists public.purchase_ppm_sizes cascade;
drop table if exists public.ppm_cancels cascade;
drop table if exists public.ppm_cancel_items cascade;
drop table if exists public.ppm_cancel_sizes cascade;
drop table if exists public.ppm_completions cascade;
drop table if exists public.garment_ppm_cancellations cascade;
drop table if exists public.garment_ppm_cancel_styles cascade;
drop table if exists public.garment_ppm_cancel_coordinates cascade;
drop table if exists public.garment_ppm_cancel_combos cascade;
drop table if exists public.garment_ppm_cancel_sizes cascade;
drop table if exists public.material_excess_plans cascade;
drop table if exists public.material_excess_plan_items cascade;
drop table if exists public.material_excess_plan_sizes cascade;
drop table if exists public.material_rates cascade;
drop table if exists public.material_rate_items cascade;
drop table if exists public.fabric_orders cascade;
drop table if exists public.fabric_order_colors cascade;
drop table if exists public.fabric_order_structures cascade;
drop table if exists public.fabric_order_styles cascade;
drop table if exists public.fabric_order_details cascade;
drop table if exists public.fabric_order_combos cascade;
drop table if exists public.fabric_order_sizes cascade;
drop table if exists public.fabric_consumptions cascade;
drop table if exists public.fabric_consumption_components cascade;
drop table if exists public.fabric_consumption_entries cascade;
drop table if exists public.fabric_consumption_sizes cascade;
drop table if exists public.fabric_consumption_combos cascade;
drop table if exists public.fabric_consumption_garment_sizes cascade;
drop table if exists public.excess_order_sizes cascade;
drop table if exists public.capacity_plans cascade;
drop table if exists public.capacity_plan_orders cascade;
drop table if exists public.capacity_plan_details cascade;
drop table if exists public.production_plans cascade;
drop table if exists public.production_plan_orders cascade;
drop table if exists public.production_plan_details cascade;

-- 0373 columns (Raagam has none of them, nor their 3 indexes).
alter table public.purchase_indents drop column if exists garment_ppm_id;
alter table public.po_item_groups   drop column if exists garment_ppm_id;
alter table public.purchase_orders  drop column if exists purchase_indent_id;

-- The 77 lv_ helpers of the tables above, each by name.
drop function if exists public.lv_accessory_bom_combinations(uuid);
drop function if exists public.lv_accessory_bom_consumption_sizes(uuid);
drop function if exists public.lv_accessory_bom_consumptions(uuid);
drop function if exists public.lv_accessory_bom_items(uuid);
drop function if exists public.lv_accessory_bom_process_stages(uuid);
drop function if exists public.lv_accessory_bom_processes(uuid);
drop function if exists public.lv_accessory_boms(uuid);
drop function if exists public.lv_bom_shortage_items(uuid);
drop function if exists public.lv_bom_shortage_sizes(uuid);
drop function if exists public.lv_bom_shortages(uuid);
drop function if exists public.lv_bom_transfer_items(uuid);
drop function if exists public.lv_bom_transfer_sizes(uuid);
drop function if exists public.lv_bom_transfers(uuid);
drop function if exists public.lv_budget_cmt_operation_sizes(uuid);
drop function if exists public.lv_budget_cmt_operations(uuid);
drop function if exists public.lv_budget_cmts(uuid);
drop function if exists public.lv_budget_heads(uuid);
drop function if exists public.lv_budget_other_entries(uuid);
drop function if exists public.lv_budget_other_entry_styles(uuid);
drop function if exists public.lv_budget_process_items(uuid);
drop function if exists public.lv_budget_processes(uuid);
drop function if exists public.lv_budget_purchase_size_rates(uuid);
drop function if exists public.lv_budget_purchases(uuid);
drop function if exists public.lv_budget_styles(uuid);
drop function if exists public.lv_budgets(uuid);
drop function if exists public.lv_capacity_plan_details(uuid);
drop function if exists public.lv_capacity_plan_orders(uuid);
drop function if exists public.lv_capacity_plans(uuid);
drop function if exists public.lv_fabric_bom_cloths(uuid);
drop function if exists public.lv_fabric_bom_combos(uuid);
drop function if exists public.lv_fabric_bom_components(uuid);
drop function if exists public.lv_fabric_bom_dye_colors(uuid);
drop function if exists public.lv_fabric_bom_fabrics(uuid);
drop function if exists public.lv_fabric_boms(uuid);
drop function if exists public.lv_garment_bom_components(uuid);
drop function if exists public.lv_garment_bom_placements(uuid);
drop function if exists public.lv_garment_bom_processes(uuid);
drop function if exists public.lv_garment_boms(uuid);
drop function if exists public.lv_garment_ppm_accessories(uuid);
drop function if exists public.lv_garment_ppm_accessory_sizes(uuid);
drop function if exists public.lv_garment_ppm_cancel_combos(uuid);
drop function if exists public.lv_garment_ppm_cancel_coordinates(uuid);
drop function if exists public.lv_garment_ppm_cancel_sizes(uuid);
drop function if exists public.lv_garment_ppm_cancel_styles(uuid);
drop function if exists public.lv_garment_ppm_cancellations(uuid);
drop function if exists public.lv_garment_ppm_combos(uuid);
drop function if exists public.lv_garment_ppm_coordinates(uuid);
drop function if exists public.lv_garment_ppm_fabric_sizes(uuid);
drop function if exists public.lv_garment_ppm_fabrics(uuid);
drop function if exists public.lv_garment_ppm_packs(uuid);
drop function if exists public.lv_garment_ppm_process_items(uuid);
drop function if exists public.lv_garment_ppm_processes(uuid);
drop function if exists public.lv_garment_ppm_quantities(uuid);
drop function if exists public.lv_garment_ppm_sizes(uuid);
drop function if exists public.lv_garment_ppms(uuid);
drop function if exists public.lv_material_bom_cloths(uuid);
drop function if exists public.lv_material_bom_fabrics(uuid);
drop function if exists public.lv_material_bom_plans(uuid);
drop function if exists public.lv_material_bom_process_sequences(uuid);
drop function if exists public.lv_material_bom_process_stages(uuid);
drop function if exists public.lv_material_bom_products(uuid);
drop function if exists public.lv_material_bom_programs(uuid);
drop function if exists public.lv_material_boms(uuid);
drop function if exists public.lv_ppm_cancel_items(uuid);
drop function if exists public.lv_ppm_cancel_sizes(uuid);
drop function if exists public.lv_ppm_cancels(uuid);
drop function if exists public.lv_ppm_completions(uuid);
drop function if exists public.lv_processing_ppm_items(uuid);
drop function if exists public.lv_processing_ppm_sizes(uuid);
drop function if exists public.lv_processing_ppm_yarns(uuid);
drop function if exists public.lv_processing_ppms(uuid);
drop function if exists public.lv_production_plan_details(uuid);
drop function if exists public.lv_production_plan_orders(uuid);
drop function if exists public.lv_production_plans(uuid);
drop function if exists public.lv_purchase_ppm_items(uuid);
drop function if exists public.lv_purchase_ppm_sizes(uuid);
drop function if exists public.lv_purchase_ppms(uuid);
