import { MARGIN_FLOOR_PCT, num, targetBasis, type ExtraChargeInput, type TermsInput } from "./calc";

/**
 * REACHING THE BUYER'S TARGET (doc/sample/ai-costing-implementation-plan.md, Part B).
 *
 * When the quote is above the buyer's target, each LEVER is worked out ALONE — "this
 * one change, and nothing else, brings the calculated FOB down to the target" — with
 * the costing's own arithmetic (`targetBasis`, which `solveTarget` reads too). Levers
 * are not combined: the merchandiser decides the mix, and a single figure per lever is
 * something a person can weigh, where a blended suggestion is not.
 *
 * Pure and read-only. Two levers (margin, rejection) are header terms and carry the
 * value that would close the gap, so the screen can offer "Try"; the cost levers span
 * many rows and are shown as the size of the change.
 */

export type Lever = {
  key: "margin" | "rejection" | "fabric_rate" | "grams" | "cmt" | "trims";
  label: string;
  /** "30% → 24.6%", "₹ 529 → ₹ 471 per kg" — the change, in the words of the field. */
  change: string;
  /** False when this lever alone cannot reach the target (it would go below zero). */
  feasible: boolean;
  /** A caution beside a feasible lever — a margin under the floor. */
  warn?: string;
  /** The header term to set, for "Try". */
  apply?: { field: "margin_pct" | "garment_waste_pct"; value: string };
};

export type TargetGap = {
  /** Quote − target, in the quoted currency. */
  over: number;
  levers: Lever[];
};

type Figures = { net: number; fabric: number; cmt: number; trims: number; grams: number };

const r2 = (n: number) => Math.round(n * 100) / 100;
const pct = (n: number) => `${r2(n)}%`;
const inr = (n: number) => `₹ ${r2(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

export function targetLevers(
  fig: Figures,
  terms: TermsInput,
  quote: number | null,
  target: number | null,
  pieces: number,
  extras?: readonly ExtraChargeInput[],
): TargetGap | null {
  if (quote == null || target == null || !(target > 0) || quote <= target + 0.005 || fig.net <= 0) return null;
  const basis = targetBasis(terms, target, pieces, extras);
  if (!basis) return null;
  const { targetInr, load } = basis;
  const m = (num(terms.margin_pct) ?? 0) / 100;
  const w = (num(terms.garment_waste_pct) ?? 0) / 100;
  const levers: Lever[] = [];

  // 1. Margin alone: net × (load + m') = targetInr.
  const mNeed = (targetInr / fig.net - load) * 100;
  levers.push({
    key: "margin",
    label: "Margin",
    change: `${pct(m * 100)} → ${pct(Math.max(mNeed, 0))}`,
    feasible: mNeed >= 0,
    warn: mNeed >= 0 && mNeed < MARGIN_FLOOR_PCT ? `under the ${MARGIN_FLOOR_PCT}% floor` : undefined,
    apply: mNeed >= 0 ? { field: "margin_pct", value: String(Math.floor(mNeed * 100) / 100) } : undefined,
  });

  // 2. Rejection (garment wastage) alone: the load without w, plus w', plus m.
  const wNeed = (targetInr / fig.net - (load - w) - m) * 100;
  levers.push({
    key: "rejection",
    label: "Rejection",
    change: `${pct(w * 100)} → ${pct(Math.max(wNeed, 0))}`,
    feasible: wNeed >= 0,
    apply: wNeed >= 0 ? { field: "garment_waste_pct", value: String(Math.floor(wNeed * 100) / 100) } : undefined,
  });

  // The cost that has to come out of net at the CURRENT margin.
  const cut = fig.net - targetInr / (load + m);

  // 3 / 4. Fabric — by its price per kg, or by its weight; the same share of fabric cost.
  if (fig.fabric > 0) {
    const share = cut / fig.fabric;
    const kg = fig.grams / 1000;
    if (kg > 0) {
      const perKgNow = fig.fabric / kg;
      levers.push({
        key: "fabric_rate",
        label: "Fabric price",
        change: `${inr(perKgNow)} → ${inr(Math.max(perKgNow - cut / kg, 0))} per kg (−${pct(share * 100)})`,
        feasible: share < 1,
      });
      levers.push({
        key: "grams",
        label: "Fabric weight",
        change: `${r2(fig.grams)} g → ${r2(Math.max(fig.grams * (1 - share), 0))} g (−${pct(share * 100)})`,
        feasible: share < 1,
      });
    }
  }
  // 5 / 6. CMT, trims — each alone.
  if (fig.cmt > 0) levers.push({ key: "cmt", label: "CMT", change: `${inr(fig.cmt)} → ${inr(Math.max(fig.cmt - cut, 0))} per piece`, feasible: cut < fig.cmt });
  if (fig.trims > 0) levers.push({ key: "trims", label: "Trims", change: `${inr(fig.trims)} → ${inr(Math.max(fig.trims - cut, 0))} per piece`, feasible: cut < fig.trims });

  return { over: r2(quote - target), levers };
}
