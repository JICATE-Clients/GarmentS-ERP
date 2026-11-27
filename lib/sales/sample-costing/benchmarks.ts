/**
 * RATE ALERTS — "is this rate far from what we usually pay?" (doc/sample/
 * ai-costing-implementation-plan.md, Part C; 0944 `costing_rate_benchmarks`).
 * Client-safe: the screen holds the benchmarks and asks this, per rate box, as the
 * operator types. Pure arithmetic — no AI, no round trip per keystroke.
 */

export type RateBench = { n: number; median: number; lo: number; hi: number; last: number; lastCode: string | null };
export type RateKind = "fabric" | "trim" | "process";
export type RateBenchmarks = Record<RateKind, Record<string, RateBench>>;

export const EMPTY_BENCHMARKS: RateBenchmarks = { fabric: {}, trim: {}, process: {} };

/** How far from the median a rate may sit before it is mentioned. */
export const ALERT_SPREAD = 0.25;
/** How many past costings a median needs before it is trusted. */
export const ALERT_MIN_COSTINGS = 3;

const money = (n: number) => `₹ ${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/**
 * The amber line under a rate, or null. ADVISORY ONLY — it never holds the cursor
 * and never refuses Save: an unusual rate is often a right one (a new mill, a
 * special finish), and a costing person must be able to type it.
 */
export function benchAlert(bench: RateBench | undefined, value: number | null | undefined): string | null {
  if (!bench || bench.n < ALERT_MIN_COSTINGS || bench.median <= 0) return null;
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  const off = (value - bench.median) / bench.median;
  // A hair of tolerance: 543.40 × 1.25 is 25.000000000000006 % off in floating point.
  if (Math.abs(off) <= ALERT_SPREAD + 1e-9) return null;
  const pct = Math.round(Math.abs(off) * 100);
  return `${pct}% ${off < 0 ? "below" : "above"} usual · ${money(bench.lo)} – ${money(bench.hi)} over ${bench.n} costings, last ${money(bench.last)}${bench.lastCode ? ` (${bench.lastCode})` : ""}`;
}

/** A typed box's value as a number — blank and junk are "no value". */
export const asRate = (v: string | null | undefined): number | null => {
  const n = Number((v ?? "").trim());
  return (v ?? "").trim() && Number.isFinite(n) ? n : null;
};
