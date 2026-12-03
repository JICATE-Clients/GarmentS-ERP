// The SAMPLE half of the GarmentS demo (user 2026-12-03): styles, Sample Entry,
// Sample Costing and the sample → order link (0850). Called by
// scripts/generate-garments-demo.mjs, which owns the ids, the buyers and the
// orders; this file only adds rows, under the same decade00- prefix, so the one
// cleanup file still removes everything.
//
// THE COSTING FIGURES ARE THE APP'S OWN. Each sheet is written as the editor's
// draft (CostingDraft), checked with the editor's own `costingProblems`, and
// turned into the jsonb `save_sample_costing` takes by `toCostingPayload` — the
// same function the Save button's server action calls. So the fabric / trims /
// CMT / gross / FOB snapshot on cost_sheets is computed exactly as on screen,
// never typed here.
//
// THROUGH THE NORMAL TABLES: SMP / PRD / CST numbers come from their triggers
// (assign_opportunity_number, assign_sample_number, assign_cost_sheet_number);
// the costing's children are written by save_sample_costing itself; the buyer's
// decision is the same two-column update `recordCustomerDecision` makes.
import {
  costingDraftSchema,
  costingInputOf,
  costingProblems,
  toCostingPayload,
  CMT_LUMP_NAME,
  TRIMS_LUMP_NAME,
  type CostingDraft,
} from "../lib/sales/sample-costing/types";
import { costingSummary, quoteKey } from "../lib/sales/sample-costing/calc";

type Q = (s: unknown) => string;
type Id = (t: string, n: number) => string;
type Buyer = { code: string; name: string; c: number; cur: string; rate: number; pfx: string };
type Order = { n: number; status: string; b: Buyer; styles: { cat: number }[] };

// Its own random stream, so adding samples never moves a single order figure
// (Ask GarmentS' tests pin the orders' totals).
let seed = 20261204;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const between = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));

// ── demo people and coordinates ───────────────────────────────────────────
// A sample has no unit of its own: it belongs to a unit through its
// merchandiser (staff.location_id), which is how the Order Entry / Sample Entry
// pickers narrow people. So each unit gets one merchandiser.
const merchandisers = [
  { code: "DM01", name: "KAVYA SRINIVASAN", unit: "HO" },
  { code: "DM02", name: "ARUN PRAKASH", unit: "U2" },
  { code: "DM03", name: "MEENA RAJAGOPAL", unit: "U3" },
];
// A coordinate is a GAR item (Sample Entry ▸ style ▸ Coordinates); one per garment category.
const coordinates = ["T-SHIRT", "POLO SHIRT", "HOODIE", "JOGGER", "DRESS"];

// ── the twelve styles ─────────────────────────────────────────────────────
// cat = index into the generator's garmentCats (TS, PO, HD, JG, KD); fab = index
// into fabricCats (SINGLE JERSEY, PIQUE, FLEECE, 1X1 RIB); comp = compositions.
const styles = [
  { no: "LA-TS-101", b: 0, cat: 0, desc: "MENS CREW NECK T-SHIRT", fab: 0, gsm: 160, comp: 0, print: true },
  { no: "LA-PO-102", b: 0, cat: 1, desc: "MENS PIQUE POLO", fab: 1, gsm: 210, comp: 0 },
  { no: "LA-HD-103", b: 0, cat: 2, desc: "UNISEX PULLOVER HOODIE", fab: 2, gsm: 300, comp: 1 },
  { no: "MK-TS-201", b: 1, cat: 0, desc: "BOYS GRAPHIC T-SHIRT", fab: 0, gsm: 150, comp: 3, print: true },
  { no: "MK-KD-202", b: 1, cat: 4, desc: "GIRLS PRINTED DRESS", fab: 0, gsm: 140, comp: 2, print: true },
  { no: "MK-PO-204", b: 1, cat: 1, desc: "KIDS PIQUE POLO", fab: 1, gsm: 200, comp: 3 },
  { no: "CO-PO-301", b: 2, cat: 1, desc: "LADIES SLIM POLO", fab: 1, gsm: 190, comp: 2 },
  { no: "CO-JG-302", b: 2, cat: 3, desc: "MENS FLEECE JOGGER", fab: 2, gsm: 280, comp: 1 },
  { no: "CO-HD-303", b: 2, cat: 2, desc: "MENS ZIP HOODIE", fab: 2, gsm: 320, comp: 1 },
  { no: "BT-TS-401", b: 3, cat: 0, desc: "LADIES V NECK T-SHIRT", fab: 0, gsm: 145, comp: 2 },
  { no: "BT-JG-402", b: 3, cat: 3, desc: "LADIES LOUNGE JOGGER", fab: 2, gsm: 260, comp: 1 },
  { no: "BT-KD-403", b: 3, cat: 4, desc: "GIRLS TIERED DRESS", fab: 0, gsm: 135, comp: 0, print: true },
];

// ── fifteen samples ───────────────────────────────────────────────────────
// costing: null = none yet; otherwise mode + where the buyer stands.
//   draft     — costing being worked on (Draft)
//   submitted — quote with the buyer (Under Progress)
//   approved  — buyer accepted (approved_at set: the SMP locks, 0725)
//   rejected  — buyer declined, reason recorded
type Plan = { st: number; type: string; unit: number; draft?: boolean; costing?: { mode: "calculated" | "direct"; status: "draft" | "submitted" | "approved" | "rejected" }; ago: number };
const samples: Plan[] = [
  { st: 0, type: "proto", unit: 0, ago: 120 },
  { st: 2, type: "pp", unit: 0, ago: 85, costing: { mode: "calculated", status: "approved" } },
  { st: 1, type: "fit", unit: 1, ago: 95, costing: { mode: "direct", status: "approved" } },
  { st: 0, type: "fit", unit: 2, ago: 6, draft: true },
  { st: 3, type: "fit", unit: 1, ago: 90, costing: { mode: "calculated", status: "approved" } },
  { st: 4, type: "sms", unit: 2, ago: 24, costing: { mode: "direct", status: "submitted" } },
  { st: 5, type: "proto", unit: 0, ago: 4, draft: true },
  { st: 7, type: "pp", unit: 1, ago: 80, costing: { mode: "direct", status: "approved" } },
  { st: 6, type: "fit", unit: 0, ago: 30, costing: { mode: "calculated", status: "submitted" } },
  { st: 8, type: "proto", unit: 2, ago: 15, costing: { mode: "calculated", status: "draft" } },
  { st: 9, type: "sms", unit: 0, ago: 45, costing: { mode: "direct", status: "rejected" } },
  { st: 10, type: "fit", unit: 1, ago: 12, costing: { mode: "direct", status: "draft" } },
  { st: 11, type: "proto", unit: 2, ago: 3, draft: true },
  { st: 4, type: "proto", unit: 1, ago: 60 },
  { st: 7, type: "proto", unit: 2, ago: 140 },
];

// Realistic INR rates per garment category (TS, PO, HD, JG, KD).
const CAT = [
  { name: "T-SHIRT", cmt: [["STITCHING", 14], ["CHECKING", 2.5], ["IRONING & PACKING", 3.5]], grams: [150, 165, 180], trims: 9, sizes: 0 },
  { name: "POLO SHIRT", cmt: [["STITCHING", 26], ["PLACKET & BUTTON", 6], ["CHECKING", 3], ["IRONING & PACKING", 4]], grams: [215, 230, 250], trims: 16, sizes: 0 },
  { name: "HOODIE", cmt: [["STITCHING", 44], ["HOOD & KANGAROO POCKET", 9], ["CHECKING", 4], ["IRONING & PACKING", 6]], grams: [430, 465, 500], trims: 24, sizes: 0 },
  { name: "JOGGER", cmt: [["STITCHING", 32], ["ELASTIC & DRAWCORD", 7], ["CHECKING", 3], ["IRONING & PACKING", 4]], grams: [340, 365, 390], trims: 19, sizes: 0 },
  { name: "KIDS DRESS", cmt: [["STITCHING", 24], ["CHECKING", 3], ["IRONING & PACKING", 4]], grams: [120, 135, 150], trims: 12, sizes: 1 },
];
const SIZES = [["S", "M", "L"], ["2-3Y", "4-5Y", "6-7Y"]];
// Fabric quality by fabricCats index: yarn mix, knitting, dyeing, finishing (₹/kg), loss %.
const FAB = [
  { q: "SINGLE JERSEY 30S COMBED", yarns: [["30S COMBED COTTON", 100, 292]], knit: 18, dye: 95, fin: 12, loss: 8, direct: 420 },
  { q: "PIQUE 24S COMBED", yarns: [["24S COMBED COTTON", 100, 281]], knit: 24, dye: 105, fin: 14, loss: 9, direct: 445 },
  { q: "3 THREAD FLEECE CVC", yarns: [["20S COMBED COTTON", 60, 268], ["150D POLYESTER", 40, 162]], knit: 32, dye: 118, fin: 22, loss: 11, direct: 395 },
  { q: "1X1 RIB 30S", yarns: [["30S COMBED COTTON", 100, 292]], knit: 26, dye: 95, fin: 12, loss: 9, direct: 455 },
];
const TRIM_LINES: [string, number, number, number][] = [
  // description, consumption, pack price ₹, pack size
  ["MAIN LABEL", 1, 520, 1000],
  ["CARE LABEL", 1, 310, 1000],
  ["HANG TAG WITH STRING", 1, 1450, 1000],
  ["POLYBAG", 1, 780, 1000],
  ["SEWING THREAD 120 TEX", 180, 98, 5000],
  ["EXPORT CARTON 5 PLY", 1, 88, 24],
];

export function sampleSection(ctx: {
  id: Id;
  q: Q;
  d: (off: number) => string;
  buyers: Buyer[];
  orders: Order[];
  unitCodes: string[];
}) {
  const { id, q, d, buyers, orders, unitCodes } = ctx;
  const L: string[] = [];
  const GAR = `(select id from public.config_lookups where kind='item_class' and code='GAR')`;
  const season = (dayOffset: number) => {
    // Delivery season of the sample, from the season master's own words.
    const m = new Date(Date.UTC(2026, 11, 3) + dayOffset * 864e5).getUTCMonth() + 1;
    return m >= 3 && m <= 5 ? "SPRING" : m <= 8 && m >= 6 ? "SUMMER" : m >= 9 && m <= 11 ? "AUTUMN" : "WINTER";
  };

  L.push(`\n-- ── samples: people, coordinates, 12 styles, 15 sample entries, 9 costings ──`);
  L.push(`insert into public.designations (id, name) values (${q(id("1b", 1))}, 'MERCHANDISER');`);
  // An explicit code keeps the staff sequence untouched AND keeps
  // sync_login_name_from_staff from renaming a real login whose employee_code
  // happens to equal a sequence number.
  L.push(`insert into public.staff (id, code, name, location_id, designation_id) values\n${merchandisers
    .map((m, i) => `  (${q(id("14", i + 1))}, ${q(m.code)}, ${q(m.name)}, (select id from public.locations where code=${q(m.unit)}), ${q(id("1b", 1))})`).join(",\n")};`);
  L.push(`insert into public.items (id, code, name, item_class_id, category_id) values\n${coordinates
    .map((c, i) => `  (${q(id("15", i + 1))}, ${q(`DEMO-COORD-${i + 1}`)}, ${q(c)}, ${GAR}, ${q(id("04", i + 1))})`).join(",\n")};`);

  const costings: { n: number; plan: Plan; styleRow: string; oppRow: string; costId: string }[] = [];
  let sizeN = 0;
  samples.forEach((p, i) => {
    const n = i + 1;
    const s = styles[p.st];
    const b = buyers[s.b];
    const oppId = id("16", n), styleId = id("17", n);
    const recv = -p.ago, due = -p.ago + between(18, 30);
    const seasonWord = season(due + 150);
    L.push(`-- sample #${n}: ${s.no} ${p.type.toUpperCase()} · ${unitCodes[p.unit]} · ${p.draft ? "draft entry" : p.costing ? `costing ${p.costing.mode} / ${p.costing.status}` : "saved, no costing yet"}`);
    L.push(`insert into public.opportunities (id, title, customer_id, stage, received_date, enquiry_against, enquiry_action, country_id, season_id, season, season_year, customer_reference, receipt_mode, receipt_date, delivery_to, delivery_mode, is_draft, multi_order, merchandiser_id)
  values (${q(oppId)}, ${q(b.name)}, ${q(id("02", s.b + 1))}, 'enquiry', ${d(recv)}, ${q(p.type === "proto" ? "new" : "repeat")}, 'quote_development', ${q(id("01", b.c + 1))},
          (select id from public.seasons where season = ${q(seasonWord)} limit 1), ${q(seasonWord)}, 2027, ${q(`${b.code}-${s.no.slice(-3)}-${p.type.toUpperCase()}`)}, 'EMAIL', ${d(recv)}, ${q(p.draft ? null : "BUYER")}, ${q(p.draft ? null : "COURIER")}, ${!!p.draft}, false, ${q(id("14", p.unit + 1))});`);
    L.push(`insert into public.styles (id, opportunity_id, sno, name, article_no, description, unit_kind, sample_qty, delivery_date, merchandiser_id, order_date, fabric_structure_id, style_category_id, gsm, tech_pack, customer_reference, receipt_mode, receipt_date, delivery_mode, accessories_reqd, billable, sample_type)
  values (${q(styleId)}, ${q(oppId)}, 1, ${q(s.desc)}, ${q(s.no)}, ${q(`${s.desc} — ${p.type.toUpperCase()} SAMPLE`)}, ${p.draft ? "null" : "'piece'"}, ${p.draft ? "null" : between(3, 8)}, ${d(due)}, ${q(id("14", p.unit + 1))}, ${d(recv)}, ${q(id("04", 21 + s.fab))}, ${q(id("04", s.cat + 1))}, ${s.gsm}, ${q(p.draft ? "to_be_received" : "received")}, ${q(`${b.code}-${s.no.slice(-3)}-${p.type.toUpperCase()}`)}, 'EMAIL', ${d(recv)}, ${q(p.draft ? null : "COURIER")}, true, false, ${q(p.type)});`);
    if (!p.draft || p.st % 2 === 0) {
      L.push(`insert into public.sample_style_coordinates (id, style_id, sno, coordinate_id) values (${q(id("18", n))}, ${q(styleId)}, 1, ${q(id("15", s.cat + 1))});`);
      L.push(`insert into public.style_sizes (id, style_id, sno, garment_size) values\n${SIZES[CAT[s.cat].sizes]
        .map((z, k) => `  (${q(id("19", ++sizeN))}, ${q(styleId)}, ${k + 1}, ${q(z)})`).join(",\n")};`);
      L.push(`insert into public.sample_style_fabric_structures (id, style_id, sno, structure_id, gsm, composition_id) values (${q(id("1c", n))}, ${q(styleId)}, 1, ${q(id("04", 21 + s.fab))}, ${s.gsm}, ${q(id("05", s.comp + 1))});`);
    }
    if (p.costing) costings.push({ n, plan: p, styleRow: styleId, oppRow: oppId, costId: id("1a", n) });
  });

  // ── costings ────────────────────────────────────────────────────────────
  L.push(`\n-- ── sample costings: header first (its trigger numbers it CST/…), then the app's own save fills it ──`);
  const approved: { costId: string; st: number; no: string }[] = [];
  for (const c of costings) {
    const s = styles[c.plan.st];
    const b = buyers[s.b];
    const cat = CAT[s.cat];
    const fab = FAB[s.fab];
    const direct = c.plan.costing!.mode === "direct";
    const sizes = SIZES[cat.sizes];
    const g = (k: number) => String(Math.round(cat.grams[k] * (s.gsm / (s.fab === 2 ? 300 : 160)) ** 0.15));
    const draft: CostingDraft = {
      header: {
        costing_mode: c.plan.costing!.mode,
        opportunity_id: c.oppRow,
        style_id: c.styleRow,
        costing_date: "2026-12-03", // replaced with a current_date offset in SQL below
        currency_code: b.cur,
        exchange_rate: String(b.rate),
        margin_pct: String(between(15, 22)),
        garment_waste_pct: "3",
        overhead_pct: "4",
        discount_pct: "",
        ship_mode: "sea",
        freight_per_pc: "",
        insurance_per_pc: "",
        buyer_target_price: "",
        commission_pct: s.b === 2 ? "3" : "",
        notes: direct ? "Direct costing from the buyer's target sheet." : "Built up from yarn, knitting and dyeing rates.",
      },
      pieces: [
        {
          key: "p1",
          piece_name: cat.name,
          coordinate_id: id("15", s.cat + 1),
          cmt: "",
          cmt_direct: false,
          lines: [
            ...(direct
              ? [{ key: "l0", kind: "cmt" as const, process_id: null, process_name: CMT_LUMP_NAME, rate: String(cat.cmt.reduce((t, [, r]) => t + Number(r), 0)) }]
              : cat.cmt.map(([nm, r], k) => ({ key: `l${k}`, kind: "cmt" as const, process_id: null, process_name: String(nm), rate: String(r) }))),
            ...(s.print ? [{ key: "e1", kind: "embellishment" as const, process_id: null, process_name: "SCREEN PRINT 2 COLOUR", rate: "7.5" }] : []),
          ],
          testing_cost: "3.5",
          bank_cost: "1.5",
          sample_cost: "",
        },
      ],
      fabrics: [
        {
          key: "f1",
          fabric_id: null,
          quality: `${fab.q} ${s.gsm} GSM`,
          yarn_rate: "",
          yarns: direct ? [] : fab.yarns.map(([nm, mix, rate], k) => ({ key: `y${k}`, item_id: null, yarn_name: String(nm), mix_pct: String(mix), rate: String(rate) })),
          knitting_rate: direct ? "" : String(fab.knit),
          dyeing_rate: direct ? "" : String(fab.dye),
          finishing_rate: direct ? "" : String(fab.fin),
          process_loss_pct: direct ? "" : String(fab.loss),
          is_direct: direct,
          direct_rate: direct ? String(fab.direct) : "",
          processes: [],
        },
      ],
      weights: sizes.map((z, k) => ({
        key: `w${k}`,
        piece_key: "p1",
        fabric_key: "f1",
        component_ids: [id("06", 1), id("06", 2)],
        size_name: z,
        weight_g: g(k),
        length_cm: "",
        width_cm: "",
        gsm: "",
        wastage_pct: "",
      })),
      trims: direct
        ? [{ key: "t0", piece_key: "p1", item_id: null, description: TRIMS_LUMP_NAME, qty: "", rate: String(cat.trims), is_direct: true, pack_price: "", pack_size: "" }]
        : TRIM_LINES.map(([desc, qty, price, size], k) => ({ key: `t${k}`, piece_key: "p1", item_id: null, description: desc, qty: String(qty), rate: "", is_direct: false, pack_price: String(price), pack_size: String(size) })),
      quotes: {},
      extras: [],
    };
    // The quote: the sheet's own calculated price, rounded up to the next 0.05.
    const calc = costingSummary(costingInputOf(draft)).groups[0]?.total.calc;
    if (calc == null) throw new Error(`demo costing #${c.n}: the sheet computes no price`);
    const quoted = Math.ceil(calc * 20) / 20;
    draft.quotes[quoteKey("p1", null)] = quoted.toFixed(2);
    draft.header.buyer_target_price = (Math.floor(quoted * 0.94 * 20) / 20).toFixed(2);

    const parsed = costingDraftSchema.parse(draft);
    const isDraft = c.plan.costing!.status === "draft";
    const problem = costingProblems(parsed, { draft: isDraft })[0];
    if (problem) throw new Error(`demo costing #${c.n}: ${problem.message}`);
    const payload = toCostingPayload(parsed, { isDraft });
    const costAgo = -c.plan.ago + between(8, 14);

    L.push(`-- costing for sample #${c.n} (${s.no}): ${c.plan.costing!.mode}, ${c.plan.costing!.status} · quote ${b.cur} ${quoted.toFixed(2)}`);
    L.push(`insert into public.cost_sheets (id, opportunity_id, style_id, costing_type, costing_for, costing_mode, status, is_draft, costing_date)
  values (${q(c.costId)}, ${q(c.oppRow)}, ${q(c.styleRow)}, 'sample', 'sample', ${q(c.plan.costing!.mode)}, 'draft', true, ${d(costAgo)});`);
    L.push(`select public.save_sample_costing(${q(c.costId)}, jsonb_set(${q(JSON.stringify(payload))}::jsonb, '{header,costing_date}', to_jsonb((${d(costAgo)})::text)));`);
    // What the action does beside the RPC (0695 / 0941).
    L.push(`update public.cost_sheets set extra_charges = ${q(JSON.stringify(payload.extras ?? []))}::jsonb, costing_mode = ${q(c.plan.costing!.mode)} where id = ${q(c.costId)};`);
    if (c.plan.costing!.status === "submitted" || c.plan.costing!.status === "approved" || c.plan.costing!.status === "rejected") {
      L.push(`update public.cost_sheets set submitted_at = (${d(costAgo + 2)})::timestamptz where id = ${q(c.costId)} and status = 'submitted';`);
    }
    if (c.plan.costing!.status === "approved") {
      L.push(`update public.cost_sheets set status = 'approved', approved_at = (${d(costAgo + 9)})::timestamptz, decided_at = (${d(costAgo + 9)})::timestamptz,
       decision_remark = 'BUYER CONFIRMED BY EMAIL' where id = ${q(c.costId)} and status = 'submitted';`);
      approved.push({ costId: c.costId, st: c.plan.st, no: s.no });
    }
    if (c.plan.costing!.status === "rejected") {
      L.push(`update public.cost_sheets set status = 'rejected', decided_at = (${d(costAgo + 7)})::timestamptz,
       decision_remark = ${q(`BUYER TARGET IS ${b.cur} ${(quoted * 0.88).toFixed(2)} — PRICE TOO HIGH FOR THIS RANGE`)} where id = ${q(c.costId)} and status = 'submitted';`);
    }
  }

  // ── the sample → order link (0850) ──────────────────────────────────────
  // Each buyer-approved costing is the source of one confirmed demo order's
  // style line: same buyer, same garment category. Written while the orders are
  // still OPEN — the order lock refuses a style change once they are approved.
  let styleN = 0;
  const styleIdOf = new Map<string, string>();
  for (const o of orders) o.styles.forEach((_, k) => styleIdOf.set(`${o.n}:${k}`, id("12", ++styleN)));
  const used = new Set<number>();
  const links: { costId: string; order: number; style: string; no: string }[] = [];
  for (const a of approved) {
    const s = styles[a.st];
    const o = orders.find(
      (x) => !used.has(x.n) && ["approved", "in_production"].includes(x.status) && x.b.code === buyers[s.b].code && x.styles.some((y) => y.cat === s.cat),
    );
    if (!o) throw new Error(`demo: no confirmed ${buyers[s.b].code} order with a ${CAT[s.cat].name} style to link ${a.no} to`);
    used.add(o.n);
    const k = o.styles.findIndex((y) => y.cat === s.cat);
    links.push({ costId: a.costId, order: o.n, style: styleIdOf.get(`${o.n}:${k}`)!, no: a.no });
  }
  L.push(`\n-- ── sample → order: the 4 buyer-approved costings are the source of 4 confirmed orders' style lines (0850) ──`);
  for (const l of links) {
    L.push(`update public.garment_order_amendment_styles set sample_cost_sheet_id = ${q(l.costId)} where id = ${q(l.style)}; -- ${l.no} → order #${l.order}`);
  }

  const check = `
-- ── self-check: the sample half is whole ──────────────────────────────────
do $$
declare n int;
begin
  select count(*) into n from public.opportunities where id::text like 'decade00-%' and code is null;
  if n <> 0 then raise exception 'demo: % sample entries took no SMP number', n; end if;
  select count(*) into n from public.styles where id::text like 'decade00-%' and sample_no is null;
  if n <> 0 then raise exception 'demo: % styles took no PRD number', n; end if;
  select count(*) into n from public.cost_sheets where id::text like 'decade00-%' and (code is null or gross_cost is null);
  if n <> 0 then raise exception 'demo: % costings have no CST number or no gross cost', n; end if;
  select count(*) into n from public.cost_sheets where id::text like 'decade00-%' and status = 'approved';
  if n <> ${approved.length} then raise exception 'demo: expected ${approved.length} approved costings, got %', n; end if;
  select count(*) into n from public.garment_order_amendment_styles where sample_cost_sheet_id::text like 'decade00-%';
  if n <> ${links.length} then raise exception 'demo: expected ${links.length} order styles linked to a sample, got %', n; end if;
end $$;`;

  const cleanup = `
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
`;
  return { seed: L.join("\n"), check, cleanup, links, counts: { samples: samples.length, styles: new Set(samples.map((p) => p.st)).size, costings: costings.length } };
}
