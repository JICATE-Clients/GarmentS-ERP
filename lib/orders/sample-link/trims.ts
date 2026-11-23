/**
 * A SAMPLE COSTING'S TRIMS, AS UNITS PER GARMENT PER MATERIAL — the IWO
 * Accessories Plan's reading (`iwo-material-bom/sample-fill.ts`), which
 * multiplies it by the SWO's pieces. The ORDER's Material BOM has its own plan
 * (`bom-fill.ts`, 2026-11-16: every trim becomes a line, a Direct one with its
 * consumption blank) and reads only the shared trim rule below.
 *
 * `qty` on a costing trim is "units per garment" (0694). Two trim rows of one
 * material (a button on the body and on the cuff) are one figure. A trim with
 * no MATERIAL named (typed description only) cannot be a line, so it is
 * returned in `skipped`, never dropped silently. `noQty` names a trim with a
 * material and no consumption; the IWO plan passes over those quietly, as it
 * always has.
 *
 * PURE — the screens and `check:iwo-material-bom-fill` read one rule.
 */
import { trimCostPerPiece } from "@/lib/sales/sample-costing/calc";

export type CostingTrim = {
  item_id: string | null;
  description: string | null;
  qty: number | null;
  /** A Direct-rate trim — said as such when it has no consumption to copy. */
  direct?: boolean;
};

export function trimsPerGarment(
  trims: readonly CostingTrim[],
  label: string,
): { perGarment: Map<string, number>; skipped: string[]; noQty: string[] } {
  const perGarment = new Map<string, number>();
  const skipped: string[] = [];
  const noQty: string[] = [];
  for (const t of trims) {
    const q = t.qty ?? 0;
    const name = (t.description ?? "").trim() || "a trim";
    if (!(q > 0)) {
      if (t.item_id) {
        noQty.push(
          t.direct
            ? `${label}: ${name} (Direct rate per piece on the costing — enter its consumption)`
            : `${label}: ${name} (no consumption on the costing)`,
        );
      }
      continue;
    }
    if (!t.item_id) {
      skipped.push(`${label}: ${name} (no material on the costing)`);
      continue;
    }
    perGarment.set(t.item_id, (perGarment.get(t.item_id) ?? 0) + q);
  }
  return { perGarment, skipped, noQty };
}

/**
 * THE ONE RULE FOR READING A COSTING TRIM (lead decision 2026-11-16) — Order
 * Entry's seed (`service.ts`), the Material BOM fill and the Budget's sample
 * rates (`rates.ts`) all call these, so one trim gives one answer everywhere.
 *
 *   Package price (`is_direct === false`): consumption = qty; unit rate =
 *       pack_price ÷ pack_size (a blank size counts as 1; a size ≤ 0 → none).
 *   Direct rate (anything else, including rows from before 0694): the costing
 *       states ONE figure, ₹ per PIECE. It has no consumption to give — the
 *       qty box is hidden once Direct is ticked, so a stored qty may be stale
 *       and is NEVER read. A per-unit rate exists only against a consumption
 *       the ORDER states (its Material BOM's No of Items ÷ Per Pieces).
 *
 * `sampleTrimCostPerPiece` IS calc.ts `trimCostPerPiece`, the figure the
 * costing itself priced — so the quote and these readers cannot disagree.
 */
export type CostingTrimTerms = {
  qty: string | number | null;
  rate: string | number | null;
  is_direct?: boolean | null;
  pack_price?: string | number | null;
  pack_size?: string | number | null;
};

const n = (v: string | number | null | undefined): number | null => {
  if (v == null) return null;
  const t = String(v).trim();
  if (t === "") return null;
  const x = Number(t);
  return Number.isFinite(x) ? x : null;
};
const str = (v: string | number | null | undefined) => (v == null ? "" : String(v));

export const isDirectTrim = (t: Pick<CostingTrimTerms, "is_direct">) => t.is_direct !== false;

/** ₹ per garment as the costing priced it; null when the line is invalid or empty. */
export function sampleTrimCostPerPiece(t: CostingTrimTerms): number | null {
  const r = trimCostPerPiece({
    qty: str(t.qty),
    rate: str(t.rate),
    is_direct: t.is_direct ?? undefined,
    pack_price: str(t.pack_price),
    pack_size: str(t.pack_size),
  });
  return r.problem || !(r.cost > 0) ? null : r.cost;
}

/** Units per garment the COSTING states — a package trim's qty; a Direct trim
 *  states none (the Material BOM must not invent one). */
export function sampleTrimConsumption(t: CostingTrimTerms): number | null {
  if (isDirectTrim(t)) return null;
  const q = n(t.qty);
  return q != null && q > 0 ? q : null;
}

/**
 * ₹ per unit. A package trim: pack price ÷ pack size. A Direct trim: its ₹ per
 * piece ÷ `orderConsumption` — the ORDER's units per garment — and none when
 * that is unknown or zero.
 */
export function sampleTrimUnitRate(t: CostingTrimTerms, orderConsumption: number | null): number | null {
  if (!isDirectTrim(t)) {
    const price = n(t.pack_price);
    const size = n(t.pack_size);
    if (price == null || price < 0 || (size != null && size <= 0)) return null;
    return price / (size ?? 1);
  }
  const flat = n(t.rate);
  if (flat == null || flat < 0 || orderConsumption == null || !(orderConsumption > 0)) return null;
  return flat / orderConsumption;
}

