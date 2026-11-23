import { isRefusal, type Refusal } from "@/lib/orders/budget/totals";
import { perPiece, varianceRows, type BudgetBreakdown, type VarianceRow } from "@/lib/orders/budget/breakdown";
import type { SampleComparison, SampleSheetRef } from "@/lib/orders/sample-link/baseline-calc";
import type { SampleSourceQuote } from "@/lib/orders/sample-link/types";

/**
 * THE SAMPLE QUOTE, AS THE APPROVAL'S OWN PARTS READ IT (Quote in Budget
 * Approval, 2026-11-16). One derivation for the tiles, the verdict line, the
 * chart, the Cost Lines and the Per Piece Summary — on Orders ▸ Budget
 * Approval and on the My Approvals decision sheet alike — so no two parts can
 * disagree about the quote. PURE.
 *
 * Every figure is the budget AS SUBMITTED (`card.breakdown.current`) against
 * the sample per piece. A delta against an unknown is not a delta: either side
 * refusing leaves the change a refusal, and the parts print "—".
 */
type Fig = number | Refusal;

export type QuoteView = {
  baseline: BudgetBreakdown;
  bySource: SampleSourceQuote;
  sheets: SampleSheetRef[];
  /** `varianceRows(sample, budget, 1, orderQty)` — buckets, total, selling, margin. */
  rows: VarianceRow[];
  row: (key: VarianceRow["key"]) => VarianceRow | undefined;
  profit: { quote: Fig; now: Fig; deltaPc: Fig; deltaOrder: Fig };
};

const money = (n: number) => Math.round(n * 100) / 100;
const diff = (a: Fig, b: Fig): Fig => (isRefusal(a) ? a : isRefusal(b) ? b : money(b - a));

export function quoteViewOf(
  sample: SampleComparison | null | undefined,
  current: BudgetBreakdown | null | undefined,
  orderQty: Fig | null,
): QuoteView | null {
  if (!sample?.ok || !current) return null;
  const rows = varianceRows(sample.baseline, current, 1, orderQty);
  const now = perPiece(current.profit, orderQty);
  const deltaPc = diff(sample.baseline.profit, now);
  const deltaOrder: Fig = isRefusal(deltaPc)
    ? deltaPc
    : typeof orderQty === "number" && orderQty > 0
      ? money(deltaPc * orderQty)
      : { refused: "No order quantity" };
  return {
    baseline: sample.baseline,
    bySource: sample.bySource,
    sheets: sample.sheets,
    rows,
    row: (key) => rows.find((r) => r.key === key),
    profit: { quote: sample.baseline.profit, now, deltaPc, deltaOrder },
  };
}
