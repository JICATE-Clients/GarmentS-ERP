/**
 * Vectors for `lib/orders/budget/breakdown.ts` — the MD approval card's cost
 * buckets, per-piece figures and V0 variance (client 2026-09-29).
 *
 * Every vector sits where two plausible implementations DISAGREE
 * (check-ta-schedule.mts's standard):
 *
 *   1. The fabric's job-work is PROCESS, not Fabric. The first cut regrouped
 *      the General tab, which counts `fabric_process` under Fabric, and drew
 *      budget 3 at 33% Fabric where the client's own grouping gives 26%.
 *   2. V0 is stored only as General categories, so its job-work has to be
 *      split back out of Fabric by `fabricProcessAmountOf` — both sides of a
 *      comparison must group alike or every revision "moves" cost it never moved.
 *   3. Per piece divides by ORDER qty — and each side by ITS OWN qty. A
 *      revision that doubles quantity must not read as every cost head halving.
 *   4. An unknown is never a zero: a refused side refuses the delta.
 *
 * Runs under `tsx` (the `@/lib` aliases). `npm run check:approval-breakdown`.
 */
import {
  breakdownOfBaseline,
  breakdownOfTotals,
  perPiece,
  varianceRows,
  MARGIN_TARGET_PCT,
} from "@/lib/orders/budget/breakdown";
import type { BudgetTotals } from "@/lib/orders/budget/totals";
import { sampleBaselineOfRecord, sampleComparisonOf } from "@/lib/orders/sample-link/baseline-calc";
import type { CostingRecord } from "@/lib/sales/sample-costing/types";
import { sampleCausesOf } from "@/lib/approvals/sample-causes";
import { EMPTY_SAMPLE_RATES, type SampleRateIndex } from "@/lib/orders/sample-link/rates";

let failed = 0;
function eq(label: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) {
    failed++;
    console.error(`FAIL ${label}\n  got:  ${JSON.stringify(got)}\n  want: ${JSON.stringify(want)}`);
  } else {
    console.log(`ok   ${label}`);
  }
}
const amountOf = (b: ReturnType<typeof breakdownOfTotals>, key: string) =>
  b.buckets.find((x) => x.key === key)?.amount;

// ── 1. Budget 3's real figures (2026-09-29) — the fabric job-work is Process ──
const totals = {
  sales: 1680000,
  income: 0,
  cost: 1260789.81,
  profit: 419210.19,
  profitPct: 24.95,
  unratedNotice: null,
  unpriced: [],
  pending: [],
  costBySource: {
    yarn: 437154.2,
    fabric: 0,
    fabric_process: 118206.54,
    yarn_process: 0,
    material: 401733.07,
    material_process: 0,
    garment_process: 131925,
    cmt: 105540,
    expense: 66231,
    income: 0,
  },
} as unknown as BudgetTotals;
const now = breakdownOfTotals(totals);
eq("1a Fabric = yarn + fabric only", amountOf(now, "fabric"), 437154.2);
eq("1b Process carries the fabric job-work", amountOf(now, "process"), 250131.54);
eq("1c CMT & Overheads = CMT + other expense", amountOf(now, "cmt_overheads"), 171771);
eq("1d Fabric share 26.02% (not 33.06%)", now.buckets[0].pct, 26.02);

// ── 2. V0 from General categories: its job-work moves out of Fabric ──
// A grouping-2 baseline counts fabric_process INSIDE `fabric`.
const v0 = breakdownOfBaseline(
  {
    yarn: 400000,
    fabric: 100000, // of which 100000 is job-work
    processing: 120000,
    accessories: 380000,
    cmt: 100000,
    other: 60000,
    sales: 1600000,
    income: 0,
    profit: 440000,
    margin: 27.5,
  },
  100000,
);
eq("2a V0 Fabric loses its job-work", amountOf(v0, "fabric"), 400000);
eq("2b V0 Process gains it", amountOf(v0, "process"), 220000);
eq(
  "2c V0 job-work unknown → Fabric AND Process refuse, never guess",
  [amountOf(breakdownOfBaseline({ yarn: 1, fabric: 1, processing: 1, sales: 10 }, { refused: "x" }), "fabric"),
   amountOf(breakdownOfBaseline({ yarn: 1, fabric: 1, processing: 1, sales: 10 }, { refused: "x" }), "process")],
  [{ refused: "x" }, { refused: "x" }],
);

// ── 3. Per piece: ORDER qty, each side its own ──
eq("3a per piece", perPiece(437154.2, 5000), 87.43);
eq("3b no quantity is not ₹0/pc", perPiece(1000, 0), { refused: "No order quantity" });
const doubled = varianceRows(v0, now, 2500, 5000);
const fabricRow = doubled.find((r) => r.key === "fabric")!;
eq("3c V0 per piece uses V0's qty", fabricRow.v0, 160);
eq("3d now per piece uses now's qty", fabricRow.now, 87.43);
eq("3e delta is per piece, not per order", fabricRow.delta, -72.57);

// ── 4. Unknowns refuse; margin is compared in points ──
const unknownQty = varianceRows(v0, now, null, 5000);
eq("4a V0 qty unknown → delta refuses", unknownQty[0].delta, { refused: "No order quantity" });
const margin = doubled.find((r) => r.key === "margin")!;
eq("4b margin delta in points", margin.delta, -2.55);
eq("4c the 15% line is the declared constant", MARGIN_TARGET_PCT, 15);

// ── 5. Sample Quote vs Order Budget (spec 2026-11-16) ──
//   One piece: fabric 500/KG × 200 g = 100, CMT 50, trims 20 → net 170;
//   overhead 10% = 17, margin 20% = 34 → price ₹221 (2.7625 at 80).
//   CMT & Overheads = CMT + overhead = 67; total 187; margin 34/221 = 15.38%
//   — of the SELLING PRICE, like the budget's, not the costing's 20% of net.
const record = (over: Partial<CostingRecord> = {}, header: Record<string, string> = {}): CostingRecord =>
  ({
    id: "cs1",
    code: "CST/0001",
    version: 1,
    status: "approved",
    is_draft: false,
    parent_id: null,
    decision_remark: null,
    draft: {
      header: {
        opportunity_id: null, style_id: null, costing_date: "", currency_code: "USD", exchange_rate: "80",
        margin_pct: "20", garment_waste_pct: "0", overhead_pct: "10", discount_pct: "0", ship_mode: "",
        freight_per_pc: "0", insurance_per_pc: "0", buyer_target_price: "", commission_pct: "", notes: "",
        ...header,
      },
      pieces: [{ key: "p1", piece_name: "TOP", coordinate_id: null, cmt: "50", cmt_direct: true, lines: [], testing_cost: "", bank_cost: "", sample_cost: "" }],
      fabrics: [{ key: "f1", fabric_id: "fab", quality: "", yarn_rate: "", yarns: [], knitting_rate: "", dyeing_rate: "", finishing_rate: "", process_loss_pct: "", is_direct: true, direct_rate: "500", processes: [] }],
      weights: [{ key: "w1", piece_key: "p1", fabric_key: "f1", component_ids: ["c"], size_name: null, weight_g: "200", length_cm: "", width_cm: "", gsm: "", wastage_pct: "" }],
      trims: [{ key: "t1", piece_key: "p1", item_id: "i", description: "LABEL", qty: "", rate: "20", is_direct: true, pack_price: "", pack_size: "" }],
      quotes: {},
      extras: [],
    },
    ...over,
  }) as CostingRecord;
const sb = sampleBaselineOfRecord(record(), "SMP/26-27/0042");
eq("5a sample buckets per piece", "perPiece" in sb ? sb.perPiece : sb, { fabric: 100, process: 0, trims: 20, cmt_overheads: 67 });
eq("5b selling in rupees at the costing's rate", "perPiece" in sb ? sb.sellingPerPiece : sb, 221);
eq("5c margin is % of selling price", "perPiece" in sb ? sb.marginPct : sb, 15.38);
eq("5d an unapproved costing refuses", sampleBaselineOfRecord(record({ status: "submitted" }), "SMP/1"), {
  refused: "SMP/1's costing is submitted, not buyer-approved",
});
const noRate = sampleBaselineOfRecord(record({}, { exchange_rate: "" }), "SMP/2");
eq("5e no exchange rate → no rupee price, costs still known", "perPiece" in noRate ? [noRate.sellingPerPiece, noRate.perPiece.fabric] : noRate, [null, 100]);

eq("5f no style links a sample → nothing to compare", sampleComparisonOf([{ style: "A", qty: 1, costSheetId: null }], () => sb), null);
eq(
  "5g a partial link refuses, never a partial number",
  sampleComparisonOf(
    [
      { style: "A", qty: 1, costSheetId: "cs1" },
      { style: "B", qty: 1, costSheetId: null },
      { style: "C", qty: 1, costSheetId: null },
    ],
    () => sb,
  ),
  { ok: false, smpNos: ["SMP/26-27/0042"], refused: "2 of 3 styles have no approved sample" },
);
const one = sampleComparisonOf([{ style: "A", qty: 5000, costSheetId: "cs1" }], () => sb);
if (one?.ok) {
  // The budget for the same 5000 pcs: fabric rose to ₹110/pc, selling unchanged.
  const amounts: Record<string, number> = { fabric: 550000, process: 0, trims: 100000, cmt_overheads: 335000 };
  const budgetNow = { ...now, sales: 1105000, buckets: now.buckets.map((b) => ({ ...b, amount: amounts[b.key] })), profitPct: 10.86 };
  const rows = varianceRows(one.baseline, budgetNow, 1, 5000);
  eq("5h sample side is per piece already (qty 1)", rows.find((r) => r.key === "fabric")!.v0, 100);
  eq("5i variance is order − sample, per piece", rows.find((r) => r.key === "fabric")!.delta, 10);
  eq("5j selling price row compares per piece", rows.find((r) => r.key === "selling")!.delta, 0);
  eq("5k margin in points", rows.find((r) => r.key === "margin")!.delta, -4.52);
} else eq("5h a single linked style compares", one, "ok");
// Two styles, 3000 + 1000 pcs: weighted by PO qty, margin of the blend.
const sb2 = { ...(sb as Exclude<typeof sb, { refused: string }>), cost_sheet_id: "cs2", perPiece: { fabric: 60, process: 0, trims: 20, cmt_overheads: 67 }, bySource: { ...(sb as Exclude<typeof sb, { refused: string }>).bySource, fabric: 60 }, sellingPerPiece: 181 };
const two = sampleComparisonOf(
  [
    { style: "A", qty: 3000, costSheetId: "cs1" },
    { style: "B", qty: 1000, costSheetId: "cs2" },
  ],
  (id) => (id === "cs1" ? sb : sb2),
);
eq("5l weighted by PO qty", two?.ok ? two.baseline.buckets.find((b) => b.key === "fabric")!.amount : two, 90);
// 136000 profit ÷ 844000 sales = 16.11 — a qty-weighted mean of the two margins would say 16.23.
eq("5m blend margin = profit ÷ sales", two?.ok ? two.baseline.profitPct : two, 16.11);

// ── 6. The sample split by BUDGET SOURCE (Quote in Budget Approval, 2026-11-16) ──
//   A knitted fabric: yarn 200/KG, knitting 30 + dyeing 70, loss 10%, 200 g.
//   Price/KG = 300 × 1.1 = 330 → fabric cost 66.00. Split: yarn 0.2 × 200 × 1.1
//   = 44.00, fabric processing 0.2 × 100 × 1.1 = 22.00 — the loss multiplies
//   both, so they sum to the costing's own fabric cost exactly.
const knitted = record(
  {},
  {},
);
knitted.draft.fabrics = [
  { ...knitted.draft.fabrics[0], is_direct: false, direct_rate: "", yarn_rate: "200", knitting_rate: "30", dyeing_rate: "70", process_loss_pct: "10" },
];
const ks = sampleBaselineOfRecord(knitted, "SMP/3");
const kb = "bySource" in ks ? ks : null;
eq("6a yarn = yarn rate × KG × (1 + loss)", kb?.bySource.yarn, 44);
eq("6b fabric processing = process rates × KG × (1 + loss)", kb?.bySource.fabric_process, 22);
eq("6c no bought fabric on a knitted sheet", kb?.bySource.fabric, 0);
eq("6d Fabric bucket = yarn + bought fabric; Process = job-work + embellishment", kb ? [kb.perPiece.fabric, kb.perPiece.process] : null, [44, 22]);
{
  const sumSources = kb ? Object.values(kb.bySource).reduce<number>((t, v) => t + (v ?? 0), 0) : NaN;
  const sumBuckets = kb ? kb.perPiece.fabric + kb.perPiece.process + kb.perPiece.trims + kb.perPiece.cmt_overheads : NaN;
  eq("6e the split sums to the buckets", Math.round(sumSources * 100) / 100, Math.round(sumBuckets * 100) / 100);
}
eq("6f heads a costing cannot split are null, never a guess", kb ? [kb.bySource.yarn_process, kb.bySource.material_process] : null, [null, null]);
eq("6g CMT and Other expense split the old CMT & Overheads (CMT 50; overhead 10% of net 136 = 13.6)", kb ? [kb.bySource.cmt, kb.bySource.expense] : null, [50, 13.6]);
eq("6h the blend carries the split, weighted", (() => {
  const two = sampleComparisonOf(
    [
      { style: "A", qty: 1, costSheetId: "k" },
      { style: "B", qty: 3, costSheetId: "d" },
    ],
    (id) => (id === "k" ? ks : sb),
  );
  return two?.ok ? [two.bySource.yarn, two.bySource.fabric] : two;
})(), [11, 75]);

// ── 7. "Priced above the sample" — the causes ──
const rateIx: SampleRateIndex = {
  ...EMPTY_SAMPLE_RATES,
  books: {
    o1: [
      {
        style_ref_no: "",
        book: { label: "SMP/1", trims: [], yarns: [], yarnRate: null, fabrics: [], embellishments: [], cmt: [{ coordinate_id: null, rate: 50 }], cmtOps: [] },
      },
    ],
  },
};
const cmtLine = (rate: number, qty: number) => ({ source: "cmt", garment_order_id: "o1", qty, rate, rate_type: "per_unit", description: "STITCHING" });
const causes = sampleCausesOf([cmtLine(55, 1000), cmtLine(50, 1000), { ...cmtLine(60, 1000), is_foc: true }], rateIx, 1000);
eq("7a effect /pc = (budget − sample) × Reqd ÷ order qty", causes.lines.map((l) => [l.label, l.sample, l.budget, l.effectPc]), [["STITCHING", 50, 55, 5]]);
eq("7b lines at the sample rate are counted, FOC is not compared", [causes.atSample, causes.compared], [1, 2]);
eq("7c no order quantity → compared, but no effect is invented", sampleCausesOf([cmtLine(55, 1000)], rateIx, null).lines.length, 0);

if (failed) {
  console.error(`\ncheck:approval-breakdown — ${failed} failed`);
  process.exit(1);
}
console.log("\ncheck:approval-breakdown — all vectors hold");
