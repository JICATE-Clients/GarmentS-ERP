-- ============================================================================
-- GarmentS ERP — what a buyer PO needs to become a full order in the demo
-- (user 2026-12-03). Run after garments-demo.sql; garments-demo-cleanup.sql
-- removes it. One consignee, one rejection rule, and the common trims as
-- materials, linked to the demo sample costings' own trim rows so the
-- Accessories Plan fills.
-- Run as ONE transaction (the Management API does; in psql use -1).
-- ============================================================================

insert into public.consignees (id, code, name, customer_id, country_id, address_country_id, inactive, is_draft)
select 'decade00-0000-4000-8000-300000000001', 'DEMO-CONS-1', 'LARKSPUR DISTRIBUTION CENTRE', c.id, k.id, k.id, false, false
  from public.customers c, public.countries k
 where c.id = 'decade00-0000-4000-8000-020000000001' and k.code = 'GB';

insert into public.garment_rejection_rules (id, effective_from, rule, inactive)
values ('decade00-0000-4000-8000-310000000001', current_date - 180, 'STANDARD 2%', false);
insert into public.garment_rejection_rule_lines (id, rule_id, sno, range_label, from_value, to_value, rejection_allowance, allowance_type)
values ('decade00-0000-4000-8000-320000000001', 'decade00-0000-4000-8000-310000000001', 1, 'ANY QUANTITY', 1, null, 2, 'percent');

insert into public.categories (id, name, short_name, item_class_id)
select v.id::uuid, v.name, v.name, l.id
  from (values
    ('decade00-0000-4000-8000-040000000031', 'LABELS', 'SEW'),
    ('decade00-0000-4000-8000-040000000032', 'SEWING THREAD', 'SEW'),
    ('decade00-0000-4000-8000-040000000033', 'HANG TAGS', 'PACK'),
    ('decade00-0000-4000-8000-040000000034', 'POLYBAGS', 'PACK'),
    ('decade00-0000-4000-8000-040000000035', 'CARTONS', 'PACK')) v(id, name, class)
  join public.config_lookups l on l.kind = 'item_class' and l.code = v.class;

insert into public.items (id, code, name, item_class_id, category_id, uom_id, base_uom_id, stock_uom_id, billing_uom_id, planning_uom_id, purchase_uom_id)
select v.id::uuid, v.code, v.name, c.item_class_id, c.id, u.id, u.id, u.id, u.id, u.id, u.id
  from (values
    ('decade00-0000-4000-8000-150000000011', 'DEMO-TRIM-1', 'MAIN LABEL',            'decade00-0000-4000-8000-040000000031', 'nos'),
    ('decade00-0000-4000-8000-150000000012', 'DEMO-TRIM-2', 'CARE LABEL',            'decade00-0000-4000-8000-040000000031', 'nos'),
    ('decade00-0000-4000-8000-150000000013', 'DEMO-TRIM-3', 'SEWING THREAD 120 TEX', 'decade00-0000-4000-8000-040000000032', 'mtr'),
    ('decade00-0000-4000-8000-150000000014', 'DEMO-TRIM-4', 'HANG TAG WITH STRING',  'decade00-0000-4000-8000-040000000033', 'nos'),
    ('decade00-0000-4000-8000-150000000015', 'DEMO-TRIM-5', 'POLYBAG',               'decade00-0000-4000-8000-040000000034', 'nos'),
    ('decade00-0000-4000-8000-150000000016', 'DEMO-TRIM-6', 'EXPORT CARTON 5 PLY',   'decade00-0000-4000-8000-040000000035', 'nos')) v(id, code, name, cat, uom)
  join public.categories c on c.id = v.cat::uuid
  join public.uoms u on u.code = v.uom;

-- NOT THE CARTON: its costing row reads "1 per garment, 24 to a pack", which the
-- Accessories Plan would take as one carton per garment.
update public.sample_costing_trims t
   set item_id = i.id
  from public.items i
 where i.id::text like 'decade00-0000-4000-8000-15000000001%'
   and i.name = t.description
   and i.code <> 'DEMO-TRIM-6'
   and t.item_id is null
   and t.cost_sheet_id in (select id from public.cost_sheets where opportunity_id::text like 'decade00-%');

do $$
declare n int;
begin
  select count(*) into n from public.items where code like 'DEMO-TRIM-%';
  if n <> 6 then raise exception 'demo: expected 6 trims, got %', n; end if;
  select count(*) into n from public.consignees where id::text like 'decade00-%';
  if n <> 1 then raise exception 'demo: expected 1 consignee, got %', n; end if;
end $$;
