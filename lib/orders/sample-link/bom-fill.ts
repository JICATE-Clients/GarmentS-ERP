/**
 * Orders ▸ Material BOM ▸ FILL FROM APPROVED SAMPLE (spec 2026-11-16; "fetch
 * all possible data", user 2026-11-16).
 *
 * The order's style lines name the buyer-approved sample costing they were
 * quoted from (`sample_cost_sheet_id`, 0850). EVERY trim on it that names a
 * material becomes a line here, with everything the sample can answer:
 *
 *   Material        ← trim.item_id (the screen adds what the ITEM MASTER gives:
 *                     category, units, Excess % from the category)
 *   Specification   ← trim.description (distinct descriptions of the material,
 *                     joined), when the line's own is blank
 *   No of Items     ← Σ qty per garment — PACKAGE-priced trims only;
 *   Per Pieces      ← 1                    same condition
 *   Style           ← the style line the sample is linked on (see STYLE SCOPE)
 *
 * A DIRECT-RATE TRIM IS ADDED WITH ITS CONSUMPTION BLANK. Its qty box is hidden
 * on the costing once Direct is ticked, so a stored qty may be stale and is
 * never read; the BOM never invents a consumption either. The blank Items/Pcs
 * are mandatory, so the editor's hold lands the cursor there and Save waits for
 * the operator's figure. A material priced Direct on one trim row and Package
 * on another is treated as Direct (one figure would be a guess).
 *
 * Not answered by a sample, left for the operator: Attribute (how the line
 * splits), Supply Type / Vendor, Item Colour, Size, Brand. The estimated rate is
 * left out deliberately — the client removed it from this screen and the Order
 * Budget takes the sample's rate itself, visibly marked (`rates.ts`). A trim's
 * PIECE has no home on a BOM line (Component is a garment panel, not a
 * coordinate), so the screen names the pieces in its message.
 *
 * BLANK CELLS ONLY, NOTHING SAVED HERE. A line already on the BOM for the same
 * material and style scope keeps what the operator typed: it takes the
 * sample's figure only while BOTH Items and Pcs are blank, and its description
 * only while Specification is blank. The screen applies the plan; Save stores
 * it through the BOM's own save and lock guard.
 *
 * STYLE SCOPE. A line with no Style applies to every style of the order, so a
 * material is one unscoped line only when the order has one style, or every
 * style is linked and all their samples say the same about it. Otherwise one
 * line per linked style. An existing unscoped line for the material covers
 * every style, so no style-scoped twin is added beside it.
 *
 * PURE — no React, no database.
 */
export type SampleBomTrim = {
  item_id: string | null;
  description: string | null;
  /** Units per garment the COSTING vouches for — null on a Direct trim. */
  qty: number | null;
  direct: boolean;
  /** The costing piece's name (TOP, BOTTOM …), for the message only. */
  piece: string | null;
};

export type StyleSampleTrims = {
  /** The style line's ref, normalised (trimmed, upper-cased). */
  style_ref_no: string;
  /** "SMP/26-27/0042 · CST/26-27/0007", for the messages. */
  label: string;
  trims: readonly SampleBomTrim[];
};

export type BomFillRow = {
  key: string;
  item_id: string | null;
  style_ref_no: string;
  no_of_items: string;
  per_pieces: string;
  specification: string;
};

export type BomFillAdd = {
  item_id: string;
  style_ref_no: string;
  /** "" = Direct: consumption left for the operator. */
  no_of_items: string;
  specification: string;
};

export type BomFillPlan = {
  patch: { key: string; no_of_items?: string; specification?: string }[];
  add: BomFillAdd[];
  /** Lines added (or patched) with the consumption left blank — Direct trims. */
  blankConsumption: number;
  /** Trims with no material — cannot be a line. */
  skipped: string[];
  /** Distinct piece names the trims came from, when more than one. */
  pieces: string[];
};

const up = (v: string | null | undefined) => (v ?? "").trim().toUpperCase();
const fig = (n: number) => String(Math.round(n * 10000) / 10000);

type Said = { figure: string; spec: string };

export function sampleBomFill(
  rows: readonly BomFillRow[],
  samples: readonly StyleSampleTrims[],
  orderStyles: readonly string[],
  isPlannable: (itemId: string) => boolean,
  nameOf: (itemId: string) => string,
): BomFillPlan {
  const plan: BomFillPlan = { patch: [], add: [], blankConsumption: 0, skipped: [], pieces: [] };
  const pieces = new Set<string>();

  // material → style → what the sample says, in first-seen order
  const byItem = new Map<string, Map<string, Said>>();
  for (const s of samples) {
    const style = up(s.style_ref_no);
    const acc = new Map<string, { qty: number; direct: boolean; specs: string[] }>();
    for (const t of s.trims) {
      if (t.piece?.trim()) pieces.add(t.piece.trim().toUpperCase());
      if (!t.item_id) {
        if ((t.description ?? "").trim()) {
          plan.skipped.push(`${s.label}: ${(t.description ?? "").trim()} (no material on the costing)`);
        }
        continue;
      }
      const a = acc.get(t.item_id) ?? { qty: 0, direct: false, specs: [] };
      if (t.direct || t.qty == null || !(t.qty > 0)) a.direct = true;
      else a.qty += t.qty;
      const d = up(t.description);
      if (d && !a.specs.includes(d)) a.specs.push(d);
      acc.set(t.item_id, a);
    }
    for (const [item, a] of acc) {
      const m = byItem.get(item) ?? new Map<string, Said>();
      m.set(style, { figure: a.direct ? "" : fig(a.qty), spec: a.specs.join(", ") });
      byItem.set(item, m);
    }
  }
  if (pieces.size > 1) plan.pieces = [...pieces];

  const allStyles = [...new Set(orderStyles.map(up).filter(Boolean))];
  const patched = new Set<string>();
  for (const [item, styles] of byItem) {
    if (!isPlannable(item)) {
      plan.skipped.push(`${nameOf(item)} is not a sewing or packing accessory, so it cannot be a Material BOM line`);
      continue;
    }
    const said = [...styles.values()];
    const same = said.every((x) => x.figure === said[0].figure && x.spec === said[0].spec);
    const everyStyle = allStyles.length > 0 && allStyles.every((s) => styles.has(s));
    const targets: (Said & { style: string })[] =
      (everyStyle || allStyles.length <= 1) && same
        ? [{ ...said[0], style: "" }]
        : [...styles].map(([style, x]) => ({ ...x, style }));

    for (const t of targets) {
      const held = rows.find(
        (r) =>
          r.item_id === item &&
          !patched.has(r.key) &&
          (up(r.style_ref_no) === t.style || (t.style === "" && allStyles.length <= 1)),
      );
      // An unscoped line already covers every style.
      if (!held && t.style !== "" && rows.some((r) => r.item_id === item && !up(r.style_ref_no))) continue;
      if (!held) {
        plan.add.push({ item_id: item, style_ref_no: t.style, no_of_items: t.figure, specification: t.spec });
        if (!t.figure) plan.blankConsumption++;
        continue;
      }
      patched.add(held.key);
      const p: BomFillPlan["patch"][number] = { key: held.key };
      if (t.figure && !held.no_of_items.trim() && !held.per_pieces.trim()) p.no_of_items = t.figure;
      if (t.spec && !held.specification.trim()) p.specification = t.spec;
      if (p.no_of_items || p.specification) plan.patch.push(p);
    }
  }
  return plan;
}
