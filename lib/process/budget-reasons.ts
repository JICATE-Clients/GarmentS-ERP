/**
 * WHY A RATE IS MORE THAN BUDGET (client 2026-11-21: "the operator should provide a brief Reason / Note
 * explaining why the rate is over budget"). One list for the Knitting Order and the Processing Delivery —
 * Raise PO keeps its own purchase-shaped list (MOQ / whole-bag rounding mean nothing to a job worker).
 * "OTHER" opens a typed note; a line with NO approved budget has its own fixed reason.
 */
export const PROCESS_BUDGET_REASONS = ["MARKET PRICE INCREASE", "URGENT DELIVERY", "SUPPLIER NON-NEGOTIABLE", "SPECIAL QUALITY / PROCESS"] as const;
export const NO_BUDGET_REASON = "NOT IN APPROVED BUDGET";
export const OTHER_REASON = "OTHER";

/** The stored text from a pick and an optional typed note: "OTHER" stores the note itself. */
export function budgetReasonText(pick: string, note: string): string {
  const n = note.trim().toUpperCase();
  if (pick === OTHER_REASON) return n;
  return n ? `${pick} — ${n}` : pick;
}
