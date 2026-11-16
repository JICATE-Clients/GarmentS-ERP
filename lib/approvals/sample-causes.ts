import { lineInputOf } from "@/lib/orders/budget/figures";
import { isRefusal, lineInrRate, lineReqd, BUDGET_SOURCE_LABELS, type BudgetSource, type Refusal } from "@/lib/orders/budget/totals";
import { sampleRateFor, type SampleRateIndex } from "@/lib/orders/sample-link/rates";

/**
 * "PRICED ABOVE THE SAMPLE" (Quote in Budget Approval, 2026-11-16) — the budget
 * lines whose rate is not the approved sample's rate for the same thing, and
 * what each difference does to the cost of one piece sold.
 *
 * The sample's rate for a line is bom-budget's `sampleRateFor` (rates.ts) —
 * READ, never re-derived, so the approval names exactly the lines the budget
 * screen marks "from sample" or offers one for. A line that rule abstains on
 * (a unit the sample does not price in, two samples disagreeing, a lump sum,
 * FOC) is not compared at all: there is no sample rate to be above.
 *
 *   effect / pc = (budget INR rate − sample rate) × the line's Reqd ÷ order qty
 *
 * The order qty is the submitted KPIs' — per piece SOLD, the divisor every
 * other per-piece figure on the approval uses. A line whose rate or Reqd
 * refuses is counted as compared but given no effect: a delta against an
 * unknown is not a delta.
 *
 * PURE. The approval cards compute it once for the queue (`loadOrderApprovalCards`).
 */
export type SampleCause = {
  label: string;
  sample: number;
  budget: number;
  /** ₹ per piece sold; + = the budget pays more than the quote. */
  effectPc: number;
};

export type SampleCauses = {
  /** Every line priced differently, largest effect first. */
  lines: SampleCause[];
  /** Lines the sample prices that carry exactly the sample's rate. */
  atSample: number;
  /** Lines the sample prices at all. */
  compared: number;
};

type LineRow = {
  source: string | null;
  garment_order_id?: string | null;
  item_id?: string | null;
  process_id?: string | null;
  style_ref_no?: string | null;
  uom_id?: string | null;
  description?: string | null;
  is_foc?: boolean | null;
  rate_type?: string | null;
} & Parameters<typeof lineInputOf>[0];

const r4 = (n: number) => Math.round(n * 10000) / 10000;
const money = (n: number) => Math.round(n * 100) / 100;

export function sampleCausesOf(
  lines: readonly LineRow[],
  ix: SampleRateIndex,
  orderQty: number | Refusal | null,
): SampleCauses {
  const out: SampleCauses = { lines: [], atSample: 0, compared: 0 };
  const qty = typeof orderQty === "number" && orderQty > 0 ? orderQty : null;
  for (const l of lines) {
    if (l.is_foc) continue;
    const input = lineInputOf(l);
    const s = sampleRateFor(
      {
        source: l.source ?? "",
        garment_order_id: l.garment_order_id ?? null,
        item_id: l.item_id ?? null,
        process_id: l.process_id ?? null,
        style_ref_no: l.style_ref_no ?? null,
        uom_id: l.uom_id ?? null,
        rate_type: input.rate_type ?? "per_unit",
      },
      ix,
    );
    if (!s) continue;
    out.compared++;
    const rate = lineInrRate(input);
    if (isRefusal(rate)) continue;
    if (r4(rate) === r4(s.rate)) {
      out.atSample++;
      continue;
    }
    const reqd = lineReqd(input);
    if (isRefusal(reqd) || qty == null) continue;
    const label =
      (l.description ?? "").trim() || BUDGET_SOURCE_LABELS[(l.source ?? "") as BudgetSource] || "Budget line";
    out.lines.push({ label, sample: s.rate, budget: r4(rate), effectPc: money(((rate - s.rate) * reqd) / qty) });
  }
  out.lines.sort((a, b) => Math.abs(b.effectPc) - Math.abs(a.effectPc));
  return out;
}
