// Generates supabase/seed/garments-demo.sql and garments-demo-cleanup.sql
// (run: npx tsx scripts/generate-garments-demo.mjs — tsx, because the sample
// half builds its costings with the app's own TypeScript, scripts/garments-demo-samples.mts).
// Deterministic: a seeded LCG, so the same SQL comes out every run. Dates are
// written as offsets from current_date, so the demo stays current.
import fs from "node:fs";
import { sampleSection } from "./garments-demo-samples.mts";

let seed = 20261203;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));

const id = (t, n) => `decade00-0000-4000-8000-${t}${String(n).padStart(10, "0")}`;
const q = (s) => (s == null ? "null" : `'${String(s).replace(/'/g, "''")}'`);
const d = (off) => `current_date ${off < 0 ? "-" : "+"} ${Math.abs(off)}`;

// ── masters ───────────────────────────────────────────────────────────────
const countries = [
  ["GB", "UNITED KINGDOM", "OTHERS", "+44"],
  ["DE", "GERMANY", "EU", "+49"],
  ["US", "UNITED STATES", "USA", "+1"],
  ["ES", "SPAIN", "EU", "+34"],
];
const buyers = [
  { code: "LARK", name: "LARKSPUR APPAREL LTD", c: 0, cur: "GBP", rate: 106.5, pfx: "LA", city: "LEEDS" },
  { code: "MERI", name: "MERIDIAN KIDS GMBH", c: 1, cur: "EUR", rate: 90.2, pfx: "MK", city: "COLOGNE" },
  { code: "COPP", name: "COPPERLEAF OUTFITTERS INC", c: 2, cur: "USD", rate: 84.3, pfx: "CO", city: "PORTLAND" },
  { code: "BRIS", name: "BRISA TEXTIL SL", c: 3, cur: "EUR", rate: 90.2, pfx: "BT", city: "VALENCIA" },
];
const suppliers = [
  ["DS-PALM", "PALMGROVE SPINNERS PVT LTD", "With in State", false, false], // yarn
  ["DS-INDR", "INDIGO RIVER PROCESSORS", "With in State", true, false], // dyeing
  ["DS-NGKW", "NORTHGATE KNITTING WORKS", "With in State", true, false], // knitting
  ["DS-SILV", "SILVERLINE TRIMS AND LABELS", "Other State", false, false], // trims
];
const garmentCats = [
  ["TS", "T-SHIRT", 10],
  ["PO", "POLO SHIRT", 14],
  ["HD", "HOODIE", 22],
  ["JG", "JOGGER", 16],
  ["KD", "KIDS DRESS", 12],
];
const fabricCats = ["SINGLE JERSEY", "PIQUE", "FLEECE", "1X1 RIB"];
const compositions = ["100% COTTON", "60% COTTON 40% POLYESTER (CVC)", "95% COTTON 5% ELASTANE", "100% ORGANIC COTTON"];
const components = ["BODY", "SLEEVE", "COLLAR", "RIB CUFF", "POCKET", "HOOD"];
const yarnCounts = ["20S", "30S", "40S"];
const sizeGroups = [
  ["DEMO-ADULT", "ADULT S-XXL", ["S", "M", "L", "XL", "XXL"]],
  ["DEMO-KIDS", "KIDS 2-10Y", ["2-3Y", "4-5Y", "6-7Y", "8-9Y", "10Y"]],
];
const styleWords = {
  TS: ["MENS CREW NECK T-SHIRT", "LADIES V NECK T-SHIRT", "BOYS GRAPHIC T-SHIRT"],
  PO: ["MENS PIQUE POLO", "LADIES SLIM POLO"],
  HD: ["UNISEX PULLOVER HOODIE", "MENS ZIP HOODIE"],
  JG: ["MENS FLEECE JOGGER", "LADIES LOUNGE JOGGER"],
  KD: ["GIRLS PRINTED DRESS", "GIRLS TIERED DRESS"],
};
const units = ["HO", "U2", "U3"];
const capacity = [
  // code, machines, operators, shift_hours, shifts, efficiency, pieces/day, working days/week (5007)
  // Chosen so this month HO has room, U2 is comfortable and U3 is TIGHT (its two
  // December orders, about 10,600 pieces, against 450 a day x 24 working days).
  ["HO", 120, 110, 8, 1, 65, 2400, 6],
  ["U2", 90, 84, 8, 1, 60, 1500, 6],
  ["U3", 60, 55, 8, 1, 58, 450, 6],
];

// ── orders ────────────────────────────────────────────────────────────────
// status plan: 7 shipped, 10 in production, 9 approved, 10 open, 4 draft = 40
const plan = [
  ...Array(7).fill("shipped"),
  ...Array(10).fill("in_production"),
  ...Array(9).fill("approved"),
  ...Array(10).fill("open"),
  ...Array(4).fill("draft"),
];
const deliveryRange = {
  shipped: [-30, -4],
  in_production: [8, 60],
  approved: [40, 150],
  open: [55, 180],
  draft: [90, 180],
};
// T&A milestones the demo fills, offset from the delivery date.
const TA = [
  ["YRNPUR", -75], ["KNIT", -62], ["DYE", -50], ["PPAPPR", -40],
  ["CUT", -30], ["SEW", -20], ["PACK", -8], ["SHIP", 0],
];

// Trades two December orders of U2 for two January orders of U3, so U3 is the
// tight unit this month while each unit keeps its order count and each month its total.
const UNIT_SWAP = { 11: "U3", 17: "U3", 9: "U2", 15: "U2" };
let lateCand = 0;
const orders = plan.map((status, i) => {
  const n = i + 1;
  const b = buyers[i % buyers.length];
  const unit = UNIT_SWAP[n] ?? units[(i * 7) % 3]; // spreads each status over all three units
  const del = between(...deliveryRange[status]);
  const ord = Math.min(del - between(95, 125), -between(3, 40));
  const nStyles = between(1, 3);
  const total = Math.round(between(500, 20000) / 50) * 50;
  const styles = [];
  let left = total;
  for (let s = 0; s < nStyles; s++) {
    const cat = b.code === "MERI" ? pick([garmentCats[0], garmentCats[4]]) : pick(garmentCats.slice(0, 4));
    const qty = s === nStyles - 1 ? left : Math.max(100, Math.round((left * (0.3 + rnd() * 0.4)) / 50) * 50);
    left -= qty;
    styles.push({
      ref: `${b.pfx}-${cat[0]}-${String(26100 + n * 10 + s)}`,
      desc: pick(styleWords[cat[0]]),
      cat: garmentCats.indexOf(cat),
      qty,
      fob: Math.round((cat[2] * 0.45 + rnd() * 3) * 100) / 100,
    });
  }
  // late T&A: of the live orders that already have a PAST target (the earliest
  // milestone sits 75 days before delivery), every other one holds 1–2 overdue
  // steps. Choosing by index alone put every late order in one unit (the unit is
  // i-based too) or on orders with no past target at all.
  const hasPast = del - 75 < 0;
  const live = ["approved", "in_production", "open"].includes(status);
  const lateCount = live && hasPast && lateCand++ % 2 === 0 ? between(1, 2) : 0;
  return { n, status, b, unit, del, ord, styles, lateCount, po: `${b.pfx}-PO-${40000 + n * 37}` };
});

// ── seed SQL ─────────────────────────────────────────────────────────────
const L = [];
L.push(`-- ============================================================================
-- GarmentS ERP — DEMO dataset (made up; nothing here is any real company's data)
-- ============================================================================
-- Generated by scripts/generate-garments-demo.mjs (deterministic). Do not hand-edit; regenerate.
--
-- WHAT IT IS: fictional buyers, suppliers and masters, unit capacity for HO / U2
-- / U3, and 40 garment orders in every state (draft, open, approved, in
-- production, shipped) with T&A — so Ask GarmentS and the screens have something
-- to answer from. Names are invented; no real brand, no Raagam name.
--
-- EVERY ROW IS TAGGED: ids are deterministic under decade00-0000-4000-8000-…,
-- which gen_random_uuid() never produces, so garments-demo-cleanup.sql removes
-- exactly this dataset. Two-digit table tag after the prefix:
--   01 countries · 02 customers · 03 master_vendors · 04 categories ·
--   05 compositions · 06 components · 07 commodities · 08 config_lookups ·
--   09 size_groups · 0a size_group_sizes · 0b unit_capacity · 10 sales_orders ·
--   11 garment_order_amendments · 12 …_styles · 13 …_ta_activities ·
--   14 staff · 15 items (coordinates) · 16 opportunities (sample entries) · 17 styles ·
--   18 sample_style_coordinates · 19 style_sizes · 1a cost_sheets · 1b designations ·
--   1c sample_style_fabric_structures. A costing's own lines are written by
--   save_sample_costing and go with it (cascade).
--
-- THROUGH THE NORMAL TABLES: every trigger runs. sales_orders' trigger stamps
-- the RE No per unit (U2 starts after its floor of 2100); a draft takes no RE No
-- (number_deferred, as the app does). Orders are inserted OPEN, given their
-- styles and T&A, and only then approved — the order lock refuses style rows on
-- an approved order, exactly as on screen. Nothing is disabled.
--
-- DATES are offsets from current_date, so "late" and "due next month" stay true
-- whenever this is run. sales_orders.created_at is back-dated to the order date
-- (its check refuses a ship date earlier than the row's creation).
--
-- Run as ONE transaction (the Management API does; in psql use -1). Refuses to
-- run twice: clean up first.
-- ============================================================================

do $$
begin
  if exists (select 1 from public.sales_orders where id::text like 'decade00-%')
     or exists (select 1 from public.customers where id::text like 'decade00-%') then
    raise exception 'GarmentS demo data is already present — run garments-demo-cleanup.sql first';
  end if;
  if (select count(*) from public.locations where code in ('HO','U2','U3')) <> 3 then
    raise exception 'expected units HO, U2 and U3';
  end if;
end $$;
`);

L.push(`-- ── masters ─────────────────────────────────────────────────────────────`);
L.push(`insert into public.countries (id, code, name, country_group, isd_code) values\n${countries
  .map((c, i) => `  (${q(id("01", i + 1))}, ${q(c[0])}, ${q(c[1])}, ${q(c[2])}, ${q(c[3])})`).join(",\n")};`);
L.push(`insert into public.customers (id, code, name, country_id, address_country_id, city_id, currency_1, ship_mode, email) values\n${buyers
  .map((b, i) => `  (${q(id("02", i + 1))}, ${q(b.code)}, ${q(b.name)}, ${q(id("01", b.c + 1))}, ${q(id("01", b.c + 1))}, null, ${q(b.cur)}, 'SEA', ${q(`orders@${b.code.toLowerCase()}.example`)})`).join(",\n")};`);
L.push(`insert into public.master_vendors (id, code, name, vendor_type, status, is_bought_items_vendor, is_processor, is_sub_contractor) values\n${suppliers
  .map((s, i) => `  (${q(id("03", i + 1))}, ${q(s[0])}, ${q(s[1])}, ${q(s[2])}, 'Approved', ${!s[3]}, ${s[3]}, ${s[4]})`).join(",\n")};`);
L.push(`insert into public.commodities (id, item_class_id, short_name, name) values
  (${q(id("07", 1))}, (select id from public.config_lookups where kind='item_class' and code='GAR'), 'KNIT GARMENTS', 'KNITTED GARMENTS'),
  (${q(id("07", 2))}, (select id from public.config_lookups where kind='item_class' and code='FABRIC'), 'KNIT FABRIC', 'KNITTED FABRIC');`);
L.push(`insert into public.size_groups (id, size_group_no, size_group_name) values\n${sizeGroups
  .map((g, i) => `  (${q(id("09", i + 1))}, ${q(g[0])}, ${q(g[1])})`).join(",\n")};`);
let sgs = 0;
L.push(`insert into public.size_group_sizes (id, size_group_id, size_name, sort_order) values\n${sizeGroups
  .flatMap((g, i) => g[2].map((s, k) => `  (${q(id("0a", ++sgs))}, ${q(id("09", i + 1))}, ${q(s)}, ${k + 1})`)).join(",\n")};`);
L.push(`insert into public.categories (id, item_class_id, short_name, name, commodity_id, size_group_id, made) values\n${[
  ...garmentCats.map((c, i) => `  (${q(id("04", i + 1))}, (select id from public.config_lookups where kind='item_class' and code='GAR'), ${q(c[1])}, ${q(c[1])}, ${q(id("07", 1))}, ${q(id("09", c[0] === "KD" ? 2 : 1))}, 'Natural')`),
  ...fabricCats.map((c, i) => `  (${q(id("04", 20 + i + 1))}, (select id from public.config_lookups where kind='item_class' and code='FABRIC'), ${q(c)}, ${q(c)}, ${q(id("07", 2))}, null, 'Natural')`),
].join(",\n")};`);
L.push(`insert into public.compositions (id, item_class_id, short_name, name) values\n${compositions
  .map((c, i) => `  (${q(id("05", i + 1))}, (select id from public.config_lookups where kind='item_class' and code='FABRIC'), ${q(c)}, ${q(c)})`).join(",\n")};`);
L.push(`insert into public.components (id, short_name, description) values\n${components
  .map((c, i) => `  (${q(id("06", i + 1))}, ${q(c)}, ${q(c)})`).join(",\n")};`);
L.push(`insert into public.config_lookups (id, kind, code, name, is_active) values\n${yarnCounts
  .map((c, i) => `  (${q(id("08", i + 1))}, 'yarn_count', ${q(c)}, ${q(c)}, true)`).join(",\n")};`);

L.push(`\n-- ── unit capacity: pieces per day and working days a week (5007); minutes/day is computed by the table ──`);
L.push(`insert into public.unit_capacity (id, location_id, effective_from, machines, operators, shift_hours, shifts_per_day, efficiency_pct, pieces_per_day, working_days_per_week, notes) values\n${capacity
  .map((c, i) => `  (${q(id("0b", i + 1))}, (select id from public.locations where code=${q(c[0])}), (date_trunc('month', current_date) - interval '2 months')::date, ${c[1]}, ${c[2]}, ${c[3]}, ${c[4]}, ${c[5]}, ${c[6]}, ${c[7]}, 'Demo: Monday to Saturday, one 8-hour shift.')`).join(",\n")};`);

L.push(`\n-- ── 40 garment orders ───────────────────────────────────────────────────`);
let styleN = 0, taN = 0;
for (const o of orders) {
  const soId = id("10", o.n), goaId = id("11", o.n);
  const draft = o.status === "draft";
  const gross = o.styles.reduce((a, s) => a + s.qty * s.fob, 0);
  const avg = gross / o.styles.reduce((a, s) => a + s.qty, 0);
  L.push(`-- #${o.n} ${o.status} · ${o.unit} · ${o.b.name} · ${o.styles.reduce((a, s) => a + s.qty, 0)} pcs · delivery ${o.del >= 0 ? "+" : ""}${o.del} d`);
  L.push(`insert into public.sales_orders (id, location_id, number_deferred, order_date, currency_code, ship_date, delivery_date, order_qty, fob_price, total_value, created_at)
  values (${q(soId)}, (select id from public.locations where code=${q(o.unit)}), ${draft}, ${d(o.ord)}, ${q(o.b.cur)}, ${d(o.del)}, ${d(o.del)}, ${o.styles.reduce((a, s) => a + s.qty, 0)}, ${avg.toFixed(2)}, ${gross.toFixed(2)}, (${d(o.ord)})::timestamptz);`);
  L.push(`insert into public.garment_order_amendments (id, sales_order_id, is_draft, amend_date, customer_id, po_no, po_date, season, delivery_date, currency_code, ex_rate, avg_rate, gross_value, received_date)
  values (${q(goaId)}, ${q(soId)}, ${draft}, ${d(o.ord)}, ${q(id("02", buyers.indexOf(o.b) + 1))}, ${q(o.po)}, ${d(o.ord - 2)}, case when extract(month from ${d(o.del)}) between 2 and 7 then 'SS' else 'AW' end || to_char(${d(o.del)}, 'YY'), ${d(o.del)}, ${q(o.b.cur)}, ${o.b.rate}, ${avg.toFixed(2)}, ${gross.toFixed(2)}, ${d(o.ord)});`);
  L.push(`insert into public.garment_order_amendment_styles (id, amendment_id, sno, style_ref_no, style_description, description, article_no, style_category_id, po_qty, unit_kind) values\n${o.styles
    .map((s, k) => `  (${q(id("12", ++styleN))}, ${q(goaId)}, ${k + 1}, ${q(s.ref)}, ${q(s.desc)}, ${q(s.desc)}, ${q(`ART-${s.ref.slice(-5)}`)}, ${q(id("04", s.cat + 1))}, ${s.qty}, 'piece')`).join(",\n")};`);
  if (draft) continue;
  // T&A rows. Past targets are done (a few days either side) unless this order
  // carries late steps: then the latest `lateCount` past targets stay open.
  const past = TA.map(([, rel]) => o.del + rel < 0);
  const lastPast = past.lastIndexOf(true);
  const rows = TA.map(([code, rel], k) => {
    const tgt = o.del + rel;
    const isLate = o.lateCount > 0 && past[k] && k > lastPast - o.lateCount;
    let actual = null, status = "pending";
    if (o.status === "shipped" || (past[k] && !isLate)) {
      actual = Math.min(tgt + between(-2, 4), -1);
      status = "done";
    } else if (!past[k] && k === lastPast + 1 && o.status === "in_production") {
      status = "in_progress";
    }
    return `  (${q(id("13", ++taN))}, ${q(goaId)}, ${k + 1}, (select id from public.ta_activities where short_name=${q(code)}), ${Math.abs(rel - (TA[k - 1]?.[1] ?? rel - 10))}, ${d(tgt)}, ${actual == null ? "null" : d(actual)}, ${q(status)})`;
  });
  L.push(`insert into public.garment_order_amendment_ta_activities (id, amendment_id, sno, activity_id, days_required, target_date, actual_date, status) values\n${rows.join(",\n")};`);
}

const S = sampleSection({ id, q, d, buyers, orders, unitCodes: units });
L.push(S.seed);

const approvedIds = orders.filter((o) => ["approved", "in_production", "shipped"].includes(o.status)).map((o) => q(id("11", o.n)));
L.push(`\n-- ── approve (after styles and T&A exist; only the lock's allowed columns change) ──`);
L.push(`update public.garment_order_amendments
   set re_status = 'approved', re_status_at = now(), approval_status = 'approved', approved_at = now()
 where id in (${approvedIds.join(", ")});`);
for (const st of ["in_production", "shipped"]) {
  L.push(`update public.sales_orders set status = ${q(st)} where id in (${orders.filter((o) => o.status === st).map((o) => q(id("10", o.n))).join(", ")});`);
}
L.push(`
-- ── self-check: the dataset is whole ───────────────────────────────────────
do $$
declare n int;
begin
  select count(*) into n from public.garment_order_amendments where id::text like 'decade00-%';
  if n <> ${orders.length} then raise exception 'demo: expected ${orders.length} orders, got %', n; end if;
  select count(*) into n from public.sales_orders where id::text like 'decade00-%' and order_number is null;
  if n <> ${orders.filter((o) => o.status === "draft").length} then raise exception 'demo: expected ${orders.filter((o) => o.status === "draft").length} un-numbered drafts, got %', n; end if;
  select count(*) into n from public.garment_order_amendment_ta_activities where id::text like 'decade00-%' and activity_id is null;
  if n <> 0 then raise exception 'demo: % T&A rows found no activity', n; end if;
end $$;
`);
L.push(S.check);
fs.writeFileSync("supabase/seed/garments-demo.sql", L.join("\n") + "\n");

// ── cleanup SQL ──────────────────────────────────────────────────────────
fs.writeFileSync("supabase/seed/garments-demo-cleanup.sql", `-- ============================================================================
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
${S.cleanup}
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
`);
console.log("orders", orders.length, "styles", styleN, "ta", taN,
  "by unit", units.map((u) => u + "=" + orders.filter((o) => o.unit === u).length).join(" "),
  "late orders", orders.filter((o) => o.lateCount).length,
  "| samples", S.counts.samples, "styles", S.counts.styles, "costings", S.counts.costings,
  "| links", S.links.map((l) => `${l.no}→#${l.order}`).join(" "));
