import {
  costingSummary,
  fabricPricePerKg,
  gramsOf,
  num,
  processTotal,
  sizesOf,
  yarnRateOf,
  type CostingInput,
} from "@/lib/sales/sample-costing/calc";
import { costingInputOf, type CostingRecord } from "@/lib/sales/sample-costing/types";
import { isRefusal, type Refusal } from "@/lib/orders/budget/totals";
import {
  bucketOfSource,
  toSampleBreakdown,
  type BudgetBreakdown,
  type BreakdownBucketKey,
} from "@/lib/orders/budget/breakdown";
import type { SampleBaseline, SampleSourceKey, SampleSourceQuote } from "./types";

/**
 * SAMPLE QUOTE vs ORDER BUDGET — the arithmetic (spec 2026-11-16; redesigned
 * into the approval's own parts on 2026-11-16, "Quote in Budget Approval").
 * PURE, so the vectors (`scripts/check-approval-breakdown.mts`) run it without
 * a database; `baseline.ts` does the reads.
 *
 * ## ONE COSTING → ₹ PER PIECE, BY BUDGET SOURCE (`sampleSourcesOf`)
 *
 * Read through `costingInputOf(draft)` and `costingSummary` — the same input
 * builder and engine the costing screen, its Submit and its quotation PDF use,
 * so the MD sees the figures the buyer was quoted. The costing's one group
 * total is the SET (or the one piece) — one unit of the style's PO quantity.
 *
 * The split is by the budget's own Cost Lines heads, so each head can carry a
 * "Quote /pc" beside it:
 *
 *   yarn             a knitted fabric's yarn rate (the mix, else the typed
 *                    rate) × its KG per piece × (1 + process loss)
 *   fabric           a Direct (bought) fabric's rate × KG per piece — a mill's
 *                    price is for finished cloth, loss included
 *   fabric_process   a knitted fabric's knitting + dyeing + finishing + special
 *                    process rates × KG × (1 + process loss)
 *   garment_process  the embellishment lines (print / embroidery / wash)
 *   material         the trims
 *   cmt              the CMT
 *   expense          everything else the price spends that is not profit:
 *                    testing, bank, sampling + wastage + overhead + extra
 *                    overheads − discount + price charges (commission) +
 *                    freight + insurance
 *
 * The fabric heads are the costing's own derivation taken apart: price/KG is
 * (yarn + processes) × (1 + loss) and the piece's fabric cost is price/KG ×
 * its AVERAGE grams over the sizes (calc.ts `pieceFabricAvg`), so yarn ×
 * (1 + loss) × KG and processes × (1 + loss) × KG sum to it exactly — the loss
 * multiplies both, nothing is apportioned by judgement.
 *
 * TWO HEADS A COSTING CANNOT ANSWER (null, said by `SOURCE_NOT_SPLIT`):
 * yarn processing is priced among the fabric's process lines (a costing has no
 * yarn/fabric flag on a process line), so it is inside Fabric Processing; and a
 * costing has no accessory-processing head at all. A null head adds nothing to
 * the totals — its cost, if any, is in the head named — so the split still
 * sums to the costing's total.
 *
 * WHY EXPENSE TAKES THE LC DISCOUNT, THE PRICE CHARGES AND FREIGHT. The costing
 * adds them to the price to recover them (calc.ts: "a cost, never a rebate"),
 * and the budget counts its own commission and freight as Other expense.
 * Leaving them out would make the sample's Total unit cost + profit fall short
 * of its selling price, and the margin row would disagree with the cost rows.
 *
 * THE BUCKETS ARE THE SOURCES SUMMED through the budget's own
 * `BUCKET_OF_SOURCE` (`bucketOfSource`), so the sample's Fabric is yarn + bought
 * fabric and its Process is the fabric's job-work + embellishment — exactly how
 * the budget groups its own lines. (The first cut put the whole fabric cost
 * under Fabric, which compared the sample's knitting against nothing.)
 *
 * Selling price is in RUPEES: the offered price (quoted, else calculated) ×
 * the costing's exchange rate. With no exchange rate there is no rupee price:
 * selling and margin refuse; the cost rows (already ₹) still compare.
 *
 * ## SEVERAL STYLES → ONE BASELINE (`sampleComparisonOf`)
 *
 * Each style's per-piece figures weighted by that style's PO quantity. A style
 * with no approved sample REFUSES the comparison ("1 of 3 styles has no
 * approved sample") — a partial average would compare the budget's whole cost
 * against part of it. A budget whose styles carry no sample at all has nothing
 * to compare and returns null: most orders predate the link (0850, no backfill).
 */

type Fig = number | Refusal;
const money = (n: number) => Math.round(n * 100) / 100;

export const SAMPLE_SOURCES: readonly SampleSourceKey[] = [
  "yarn",
  "fabric",
  "yarn_process",
  "fabric_process",
  "material",
  "material_process",
  "garment_process",
  "cmt",
  "expense",
];

/** Why a head reads "—" against the quote. */
export const SOURCE_NOT_SPLIT: Partial<Record<SampleSourceKey, string>> = {
  yarn_process:
    "The sample costing prices yarn processing among the fabric's process lines, so it is inside Fabric Processing there",
  material_process: "The sample costing has no accessory-processing head",
};

/** The costing's cost per piece by budget source (unrounded parts, rounded heads). */
export function sampleSourcesOf(input: CostingInput, t: { cmt: number; process: number; trims: number; other: number; wastage: number; overhead: number; extraOverhead: number; discount: number; priceAdj: number }): SampleSourceQuote {
  // KG per piece per fabric, averaged over the sheet's sizes (`pieceFabricAvg`).
  const sizes = sizesOf(input.weights);
  const kgOf = new Map<string, number>();
  for (const f of input.fabrics) {
    let total = 0;
    for (const s of sizes) {
      for (const w of input.weights) {
        if (w.fabric_key !== f.key) continue;
        if (!(w.size_name == null || w.size_name === s)) continue;
        if (!input.pieces.some((p) => p.key === w.piece_key)) continue;
        total += (gramsOf(w) ?? 0) / 1000;
      }
    }
    kgOf.set(f.key, total / sizes.length);
  }
  let yarn = 0;
  let fabric = 0;
  let fabricProcess = 0;
  for (const f of input.fabrics) {
    const kg = kgOf.get(f.key) ?? 0;
    if (!(kg > 0) || fabricPricePerKg(f) == null) continue; // `componentCost` prices nothing then
    if (f.is_direct) {
      fabric += kg * (fabricPricePerKg(f) as number);
      continue;
    }
    const factor = 1 + (num(f.process_loss_pct) ?? 0) / 100;
    yarn += kg * yarnRateOf(f) * factor;
    fabricProcess +=
      kg * ((num(f.knitting_rate) ?? 0) + (num(f.dyeing_rate) ?? 0) + (num(f.finishing_rate) ?? 0) + processTotal(f)) * factor;
  }
  const h = input.terms;
  const n = Math.max(1, input.pieces.length);
  const freight = (num(h.freight_per_pc) ?? 0) * n;
  const insurance = (num(h.insurance_per_pc) ?? 0) * n;
  return {
    yarn: money(yarn),
    fabric: money(fabric),
    yarn_process: null,
    fabric_process: money(fabricProcess),
    material: money(t.trims),
    material_process: null,
    garment_process: money(t.process),
    cmt: money(t.cmt),
    expense: money(
      // The discount comes off the price (2026-11-30), so it lowers the expense bucket.
      t.other + t.wastage + t.overhead + t.extraOverhead - t.discount + t.priceAdj + freight + insurance,
    ),
  };
}

/** The four buckets, as the sources summed through the budget's own map. */
export function bucketsOfSources(q: SampleSourceQuote): Record<BreakdownBucketKey, number> {
  const out: Record<BreakdownBucketKey, number> = { fabric: 0, process: 0, trims: 0, cmt_overheads: 0 };
  for (const k of SAMPLE_SOURCES) {
    const v = q[k];
    if (v == null) continue;
    const b = bucketOfSource(k);
    out[b] = money(out[b] + v);
  }
  return out;
}

const sumOf = (q: Record<BreakdownBucketKey, number>) => money(q.fabric + q.process + q.trims + q.cmt_overheads);

/** One costing as a baseline, or why it cannot be one. */
export function sampleBaselineOfRecord(
  rec: CostingRecord,
  smpNo: string | null,
  approvedAt: string | null = null,
): SampleBaseline | Refusal {
  const label = smpNo ?? rec.code ?? "The sample";
  if (rec.status !== "approved" || rec.is_draft) {
    return { refused: `${label}'s costing is ${rec.is_draft ? "a draft" : rec.status}, not buyer-approved` };
  }
  const input = costingInputOf(rec.draft);
  const t = costingSummary(input).groups[0]?.total;
  if (!t || !(t.net > 0)) return { refused: `${label}'s costing has no costs entered` };
  const bySource = sampleSourcesOf(input, t);
  const perPiece = bucketsOfSources(bySource);
  const rateRaw = num(rec.draft.header.exchange_rate);
  const rate = rateRaw != null && rateRaw > 0 ? rateRaw : null;
  const offered = t.quoted ?? t.calc;
  const selling = rate != null && offered != null ? money(offered * rate) : null;
  const cost = sumOf(perPiece);
  return {
    cost_sheet_id: rec.id,
    smp_no: smpNo,
    costing_code: rec.code,
    version: rec.version,
    approved_at: approvedAt,
    bySource,
    perPiece,
    sellingPerPiece: selling,
    marginPct: selling != null && selling > 0 ? money(((selling - cost) / selling) * 100) : null,
  };
}

/** One style line of an order on the budget. */
export type SampleStyleLine = {
  style: string;
  /** The style's PO quantity — the weight. */
  qty: number | null;
  /** `sample_cost_sheet_id`, null = not based on a sample. */
  costSheetId: string | null;
};

/** The costings a comparison was made from — the order card's "Sample quote" row. */
export type SampleSheetRef = { smp_no: string | null; costing_code: string | null; version: number; approved_at: string | null };

export type SampleComparison =
  | { ok: true; smpNos: string[]; sheets: SampleSheetRef[]; baseline: BudgetBreakdown; bySource: SampleSourceQuote }
  | { ok: false; smpNos: string[]; refused: string };

/**
 * The budget's sample baseline from its styles and the costings they link to.
 * Null when no style links a sample (nothing to compare — not a refusal).
 */
export function sampleComparisonOf(
  styles: readonly SampleStyleLine[],
  baselineOf: (costSheetId: string) => SampleBaseline | Refusal | undefined,
): SampleComparison | null {
  const linked = styles.filter((s) => s.costSheetId);
  if (linked.length === 0) return null;

  const resolved = linked.map((s) => ({ s, b: baselineOf(s.costSheetId!) }));
  const smpNos = [
    ...new Set(
      resolved.flatMap(({ b }) => (b && !isRefusal(b) ? [(b.smp_no ?? b.costing_code ?? "").trim()] : [])).filter(Boolean),
    ),
  ];
  const refuse = (refused: string): SampleComparison => ({ ok: false, smpNos, refused });

  const missing = styles.length - linked.length;
  if (missing > 0) {
    return refuse(`${missing} of ${styles.length} styles ${missing === 1 ? "has" : "have"} no approved sample`);
  }
  for (const { b } of resolved) {
    if (!b) return refuse("A linked sample costing could not be read");
    if (isRefusal(b)) return refuse(b.refused);
  }
  const parts = resolved.map(({ s, b }) => ({ s, b: b as SampleBaseline }));

  // Weights: the PO quantity. One style needs none; several need every one.
  let weights: number[];
  if (parts.length === 1) weights = [1];
  else {
    const bad = parts.find(({ s }) => !(s.qty != null && s.qty > 0));
    if (bad) return refuse(`Style ${bad.s.style || "—"} has no PO quantity to weight its sample by`);
    weights = parts.map(({ s }) => s.qty as number);
  }
  const W = weights.reduce((t, w) => t + w, 0);
  const avg = (f: (b: SampleBaseline) => number) => money(parts.reduce((t, { b }, i) => t + f(b) * weights[i], 0) / W);

  const bySource = Object.fromEntries(
    SAMPLE_SOURCES.map((k) => [k, parts.every(({ b }) => b.bySource[k] == null) ? null : avg((b) => b.bySource[k] ?? 0)]),
  ) as SampleSourceQuote;
  const perPiece = bucketsOfSources(bySource);

  const noPrice = parts.find(({ b }) => b.sellingPerPiece == null);
  let selling: Fig;
  let marginPct: Fig;
  if (noPrice) {
    const why = { refused: `${noPrice.b.smp_no ?? noPrice.b.costing_code ?? "A sample"} has no rupee selling price (exchange rate missing)` };
    selling = why;
    marginPct = why;
  } else {
    selling = avg((b) => b.sellingPerPiece as number);
    const cost = sumOf(perPiece);
    // Margin of the BLEND — total profit over total sales, never an average of percentages.
    marginPct = selling > 0 ? money(((selling - cost) / selling) * 100) : { refused: "No selling price to measure against" };
  }
  const seen = new Set<string>();
  const sheets: SampleSheetRef[] = [];
  for (const { b } of parts) {
    if (seen.has(b.cost_sheet_id)) continue;
    seen.add(b.cost_sheet_id);
    sheets.push({ smp_no: b.smp_no, costing_code: b.costing_code, version: b.version, approved_at: b.approved_at });
  }
  return { ok: true, smpNos, sheets, baseline: toSampleBreakdown({ perPiece, selling, marginPct }), bySource };
}
