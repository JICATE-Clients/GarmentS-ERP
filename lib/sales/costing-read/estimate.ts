import { sizeMatchKey } from "./vocab";
import type { MeasureKind, TechPack } from "./types";

/**
 * GRAMS FROM THE SIZE CHART (doc/sample/ai-costing-implementation-plan.md, Part A).
 *
 * WHY: a buyer PLM tech pack prints its BOM's weight as 0.00 (the real one,
 * 1000143743 CLCC327, 2026-11-27) — the buyer leaves consumption to the factory. What
 * it DOES print is the graded size chart. So when a component has no printed weight,
 * its grams are worked out here from that chart, with the costing's own formula
 * (user's plan: "Weight (g) = (Length + Tol) × (Width + Tol) × GSM ÷ 10,000"):
 *
 *   body       front + back:  2 × (body length + tol) × (chest + tol)
 *              — the wider of chest and sweep, as a flat (½) measure;
 *              + both sleeves when the pack lists no sleeve of its own:
 *                             2 × (sleeve length + tol) × (2 × bicep + tol)
 *   sleeve     2 × (sleeve length + tol) × (2 × bicep + tol)
 *              — a sleeve measured from the CENTRE-BACK NECK (3-point) is that length
 *                less half the across-shoulder; with no bicep on the chart, the sleeve
 *                is 2 × the armhole wide (youth tee 1000143660, 2026-11-27)
 *   neck rib   1 × (neck opening + tol) × (2 × rib height + tol)   (folded rib)
 *
 * OUR ARITHMETIC, NOT THE READER'S: the AI copies the chart, this file does the sum, so
 * the figure is the same on every read and its working is printed beside it. It is an
 * ESTIMATE — a cut panel is not a rectangle and markers waste cloth — so every line
 * says so, and a weight the merchandiser typed is never touched (`applyTechPack`).
 * Parts the chart cannot size (a neck tape, a half moon, a label) are left to type.
 */

/** The allowance added to each length and width, in cm — seams, hems, the cutter's margin. */
export const ESTIMATE_TOL_CM = 2.5;
const IN = 2.54;

export type ChartEstimate = { size: string; grams: number; working: string };

type Point = TechPack["measurements"]["points"][number];

const r1 = (n: number) => Math.round(n * 10) / 10;

export function estimateFromChart(tp: TechPack): Map<number, ChartEstimate[]> {
  const out = new Map<number, ChartEstimate[]>();
  const m = tp.measurements;
  if (!m.points.length) return out;
  const toCm = m.unit === "in" ? IN : 1;
  const point = (kind: MeasureKind): Point | undefined => m.points.find((p) => p.kind === kind);
  /** One point's value in a size, in cm; a flat (½) measure is doubled to the round when `round`. */
  const at = (p: Point | undefined, size: string, round = false): number | null => {
    if (!p) return null;
    const v = p.values.find((x) => sizeMatchKey(x.size) === sizeMatchKey(size))?.value;
    if (v == null || !(v > 0)) return null;
    return v * toCm * (round && p.half_measure ? 2 : 1);
  };
  /** A flat measure as a panel width: a round (full) measure is halved. */
  const flat = (p: Point | undefined, size: string): number | null => {
    const v = at(p, size);
    if (v == null || !p) return null;
    return p.half_measure ? v : v / 2;
  };

  const sizes = [...new Set(m.points.flatMap((p) => p.values.map((v) => v.size)))];
  /** The sleeve's own length: from the shoulder seam, else from CB neck less ½ across-shoulder. */
  const sleeveLen = (size: string): { cm: number; how: string } | null => {
    const own = at(point("sleeve_length"), size);
    if (own != null) return { cm: own, how: `${r1(own)}` };
    const cb = at(point("sleeve_length_cb"), size);
    const across = at(point("across_shoulder"), size);
    if (cb == null || across == null || cb <= across / 2) return null;
    return { cm: cb - across / 2, how: `(${r1(cb)}−½×${r1(across)})` };
  };
  /** The sleeve's width: twice a flat bicep, else twice the armhole. */
  const sleeveWide = (size: string): { cm: number; how: string } | null => {
    const bicep = at(point("bicep"), size, true);
    if (bicep != null) return { cm: bicep, how: `${r1(bicep)}` };
    const arm = at(point("armhole"), size);
    return arm == null ? null : { cm: 2 * arm, how: `2×armhole ${r1(arm)}` };
  };
  const hasSleeve = tp.components.some((c) => c.role === "sleeve");
  const t = ESTIMATE_TOL_CM;
  const panel = (n: number, l: number, w: number) => n * (l + t) * (w + t);

  tp.components.forEach((c, i) => {
    const printed = c.grams != null && c.grams > 0 || c.grams_by_size.some((x) => x.grams > 0);
    if (printed || !(c.gsm != null && c.gsm > 0)) return;
    const gsm = c.gsm;
    const rows: ChartEstimate[] = [];
    for (const size of sizes) {
      let area: number | null = null;
      let working = "";
      if (c.role === "body" || c.role === "front" || c.role === "back") {
        const len = at(point("body_length"), size);
        const chest = flat(point("chest"), size);
        const sweep = flat(point("sweep"), size);
        const width = Math.max(chest ?? 0, sweep ?? 0) || null;
        if (len == null || width == null) continue;
        const n = c.role === "body" ? 2 : 1;
        area = panel(n, len, width);
        working = `${n}×(${r1(len)}+${t})×(${r1(width)}+${t})`;
        if (c.role === "body" && !hasSleeve) {
          const sl = sleeveLen(size);
          const sw = sleeveWide(size);
          if (sl && sw) {
            area += panel(2, sl.cm, sw.cm);
            working += ` + sleeves 2×(${sl.how}+${t})×(${sw.how}+${t})`;
          }
        }
      } else if (c.role === "sleeve") {
        const sl = sleeveLen(size);
        const sw = sleeveWide(size);
        if (!sl || !sw) continue;
        area = panel(2, sl.cm, sw.cm);
        working = `2×(${sl.how}+${t})×(${sw.how}+${t})`;
      } else if (c.role === "neck_rib" || c.role === "collar") {
        const open = at(point("neck_opening"), size, true);
        const h = at(point("neck_rib_height"), size);
        if (open == null || h == null) continue;
        area = panel(1, open, 2 * h);
        working = `1×(${r1(open)}+${t})×(${r1(2 * h)}+${t})`;
      } else {
        continue;
      }
      const grams = Math.round((area * gsm) / 10000 * 10) / 10;
      rows.push({ size, grams, working: `${working} cm × ${gsm} GSM ÷ 10,000` });
    }
    if (rows.length) out.set(i, rows);
  });
  return out;
}
