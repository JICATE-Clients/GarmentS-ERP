import { hasYarnMix, num, pieceCmt } from "@/lib/sales/sample-costing/calc";
import type { CostingDraft } from "@/lib/sales/sample-costing/types";
import { sampleTrimUnitRate, type CostingTrimTerms } from "./trims";

/** The one trim rule, re-exported for callers that already read this file. */
export { sampleTrimConsumption, sampleTrimCostPerPiece, sampleTrimUnitRate } from "./trims";

/**
 * Orders ▸ Budget ▸ DEFAULT RATES FROM THE APPROVED SAMPLE (spec 2026-11-16).
 *
 * An order's style lines name the buyer-approved sample costing they were
 * quoted from (0850). Where a budget line has NO rate yet, the sample's figure
 * for the same thing is offered as its rate — written into the box, marked
 * "from sample" under it, and stored only when the operator saves. A rate the
 * operator typed, a rate a BOM carried (Fabric BOM line rate, Material BOM
 * estimated rate) and a rate the approved version priced are never touched:
 * only a BLANK box is filled, and the screen skips a rate-locked line.
 *
 * ## WHICH FIGURE, PER SOURCE — and the unit each one is in
 *
 * A sample rate is filled only where it is a rate IN THE LINE'S OWN UNIT. A
 * figure in another unit is worse than none (₹/piece on a per-cone line), so a
 * mismatch abstains rather than converts.
 *
 *   material         sample_costing_trims, same item, line in the item's BASE
 *                    unit, through `sampleTrimUnitRate` (trims.ts). Package:
 *                    pack price ÷ pack size (blank = 1). Direct: its ₹ per
 *                    piece ÷ the ORDER's Material BOM consumption per garment
 *                    for that item (`consumption` below) — never the costing's
 *                    hidden qty; no known consumption → unpriced.
 *   yarn             sample_costing_fabric_yarns.rate for the same yarn item;
 *                    else the costing's ONE typed yarn_rate when every
 *                    knitted fabric on it says the same and none has a mix.
 *                    Line in KG.
 *   fabric           sample_costing_fabrics.direct_rate of a Direct (bought)
 *                    fabric — the same structure as the line's fabric where
 *                    one matches, else every direct fabric agreeing. KG.
 *   fabric_process   the same process on sample_costing_fabric_processes;
 *                    else knitting_rate for a knitting process / dyeing_rate
 *                    for a dyeing process (`processes.is_knitting/is_dyeing`),
 *                    structure-matched as above, knitted fabrics only. KG.
 *   yarn_process     the same process on sample_costing_fabric_processes
 *                    only — the costing's dyeing_rate is a FABRIC dyeing. KG.
 *   garment_process  the same process on an Embellishment line of a piece
 *                    (sample_costing_piece_processes, kind 'embellishment'),
 *                    ₹ per piece. The old print/embroidery/wash columns are not
 *                    read since 0692 and are not read here.
 *   cmt              the piece's CMT (`pieceCmt`: the flat cmt, or Σ its CMT
 *                    operation lines) — the piece whose coordinate is the
 *                    line's item, else the costing's only piece. ₹ per piece.
 *                    A line already broken up (cmt_ops) is the planner's.
 *
 * LEFT UNPRICED, deliberately: material_process (a costing has no accessory
 * processes), expense / income (typed heads), any per-lump-sum line, a FOC line,
 * a line whose unit is not the sample's, and any case where two candidate
 * figures DISAGREE — two samples on two styles quoting the same trim at two
 * rates, two fabrics of one structure at two knitting rates. Abstaining there
 * is the `lastRateFor` rule: two answers is no answer.
 *
 * ## STYLE SCOPE
 *
 * A line scoped to a style (garment process, CMT, a style-wise line) reads only
 * that style's sample. An order-wide line reads every linked sample on the
 * order, and takes a figure only when they agree.
 *
 * PURE and serialisable — the index crosses the server-action boundary and the
 * screen asks it per row.
 */
export type SampleRateBook = {
  label: string;
  trims: { item_id: string; terms: CostingTrimTerms }[];
  yarns: { item_id: string; rate: number }[];
  yarnRate: number | null;
  fabrics: {
    structure_id: string | null;
    is_direct: boolean;
    direct_rate: number | null;
    knitting: number | null;
    dyeing: number | null;
    processes: { process_id: string; rate: number }[];
  }[];
  embellishments: { process_id: string; rate: number }[];
  cmt: { coordinate_id: string | null; rate: number | null }[];
  /**
   * Each piece's CMT OPERATIONS as the costing priced them — the Budget's CMT
   * breakup prefill (`sampleCmtOpsFor`). Null when the piece is priced by its
   * flat Direct CMT (the operations, if any, were not counted), has no
   * operations, or has one with no CMT Process master row (a breakup row needs
   * one, and dropping it would under-state the quote). Two lines of one
   * operation are one row, summed (the breakup offers an operation once).
   */
  cmtOps: { coordinate_id: string | null; ops: SampleCmtOp[] | null }[];
};

export type SampleCmtOp = { cmt_process_id: string; name: string; rate: number };

export type SampleRateIndex = {
  /** garment order id → its linked style lines' books. */
  books: Record<string, { style_ref_no: string; book: SampleRateBook }[]>;
  kgUomIds: string[];
  items: Record<string, { category_id: string | null; base_uom_id: string | null }>;
  processes: Record<string, { is_knitting: boolean; is_dyeing: boolean }>;
  /**
   * order → item → the order's OWN units per garment on its latest Material
   * BOM, one entry per BOM line/slice: its style scope ("" = every style) and
   * No of Items ÷ Per Pieces (a chosen slice's own figure first; null = none).
   * Only a Direct trim reads it — see `orderConsumption`.
   */
  consumption: Record<string, Record<string, { style: string; value: number | null }[]>>;
};

export const EMPTY_SAMPLE_RATES: SampleRateIndex = { books: {}, kgUomIds: [], items: {}, processes: {}, consumption: {} };

/** The budget line as this rule reads it. */
export type SampleRateLine = {
  source: string;
  garment_order_id: string | null;
  item_id: string | null;
  process_id: string | null;
  style_ref_no: string | null;
  uom_id: string | null;
  rate_type: string;
};

export type SampleRate = { rate: number; label: string };

const pos = (v: string | null | undefined): number | null => {
  const n = num(v ?? null);
  return n != null && n > 0 ? n : null;
};
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const up = (v: string | null | undefined) => (v ?? "").trim().toUpperCase();

/** One figure when every candidate that has one agrees; else none. */
function agreed(values: readonly (number | null)[]): number | null {
  const set = new Set(values.filter((v): v is number => v != null && v > 0).map(r4));
  return set.size === 1 ? [...set][0] : null;
}

/** A costing, reduced to what a budget line can be priced from. */
export function sampleRateBookOf(draft: CostingDraft, label: string): SampleRateBook {
  const knitted = draft.fabrics.filter((f) => !f.is_direct);
  const anyMix = draft.fabrics.some((f) => hasYarnMix(f));
  return {
    label,
    trims: draft.trims
      .filter((t) => !!t.item_id)
      .map((t) => ({
        item_id: t.item_id as string,
        terms: { qty: t.qty, rate: t.rate, is_direct: t.is_direct, pack_price: t.pack_price, pack_size: t.pack_size },
      })),
    yarns: draft.fabrics.flatMap((f) =>
      f.yarns
        .map((y) => ({ item_id: y.item_id, rate: pos(y.rate) }))
        .filter((y): y is { item_id: string; rate: number } => !!y.item_id && y.rate != null),
    ),
    yarnRate: anyMix ? null : agreed(knitted.map((f) => pos(f.yarn_rate))),
    fabrics: draft.fabrics.map((f) => ({
      structure_id: f.fabric_id,
      is_direct: f.is_direct,
      direct_rate: f.is_direct ? pos(f.direct_rate) : null,
      knitting: f.is_direct ? null : pos(f.knitting_rate),
      dyeing: f.is_direct ? null : pos(f.dyeing_rate),
      processes: f.processes
        .map((p) => ({ process_id: p.process_id, rate: pos(p.rate) }))
        .filter((p): p is { process_id: string; rate: number } => !!p.process_id && p.rate != null),
    })),
    embellishments: draft.pieces.flatMap((p) =>
      p.lines
        .filter((l) => l.kind === "embellishment")
        .map((l) => ({ process_id: l.process_id, rate: pos(l.rate) }))
        .filter((l): l is { process_id: string; rate: number } => !!l.process_id && l.rate != null),
    ),
    cmt: draft.pieces.map((p) => {
      const c = pieceCmt(p);
      return { coordinate_id: p.coordinate_id, rate: c > 0 ? r4(c) : null };
    }),
    cmtOps: draft.pieces.map((p) => {
      const lines = p.lines.filter((l) => l.kind === "cmt" && (l.process_id || pos(l.rate) != null));
      if (p.cmt_direct || lines.length === 0 || lines.some((l) => !l.process_id)) {
        return { coordinate_id: p.coordinate_id, ops: null };
      }
      const byOp = new Map<string, SampleCmtOp>();
      for (const l of lines) {
        const id = l.process_id as string;
        const held = byOp.get(id);
        const rate = pos(l.rate) ?? 0;
        if (held) held.rate = r4(held.rate + rate);
        else byOp.set(id, { cmt_process_id: id, name: (l.process_name ?? "").trim(), rate: r4(rate) });
      }
      return { coordinate_id: p.coordinate_id, ops: [...byOp.values()] };
    }),
  };
}

/** The fabric lines a fabric-level line reads: its structure's, else all. */
function fabricsFor(book: SampleRateBook, structure: string | null, pred: (f: SampleRateBook["fabrics"][number]) => boolean) {
  const pool = book.fabrics.filter(pred);
  const same = structure ? pool.filter((f) => f.structure_id === structure) : [];
  return same.length ? same : pool;
}

/**
 * The ORDER's units per garment for a material line, on the line's style
 * scope: a style-scoped line reads that style's BOM rows plus the rows for
 * every style; an order-wide line reads them all. One figure, or null when
 * they disagree, any is blank, or there are none — a Direct trim is then left
 * unpriced, with no "sample ₹" offer.
 */
export function orderConsumption(line: SampleRateLine, ix: SampleRateIndex): number | null {
  if (!line.garment_order_id || !line.item_id) return null;
  const rows = ix.consumption[line.garment_order_id]?.[line.item_id] ?? [];
  const style = up(line.style_ref_no);
  const scoped = style ? rows.filter((r) => !r.style || r.style === style) : rows;
  if (scoped.length === 0 || scoped.some((r) => r.value == null)) return null;
  const set = new Set(scoped.map((r) => r4(r.value as number)));
  return set.size === 1 ? [...set][0] : null;
}

/** One book's answer for a line, or null. */
function rateInBook(line: SampleRateLine, book: SampleRateBook, ix: SampleRateIndex): number | null {
  const kg = !!line.uom_id && ix.kgUomIds.includes(line.uom_id);
  const structure = line.item_id ? (ix.items[line.item_id]?.category_id ?? null) : null;
  switch (line.source) {
    case "material": {
      if (!line.item_id) return null;
      const base = ix.items[line.item_id]?.base_uom_id ?? null;
      if (!line.uom_id || !base || line.uom_id !== base) return null;
      const cons = orderConsumption(line, ix);
      return agreed(
        book.trims
          .filter((t) => t.item_id === line.item_id)
          .map((t) => {
            const u = sampleTrimUnitRate(t.terms, cons);
            return u != null && u > 0 ? r4(u) : null;
          }),
      );
    }
    case "yarn": {
      if (!kg) return null;
      const own = book.yarns.filter((y) => y.item_id === line.item_id).map((y) => y.rate);
      return own.length ? agreed(own) : book.yarnRate;
    }
    case "fabric": {
      if (!kg) return null;
      return agreed(fabricsFor(book, structure, (f) => f.is_direct).map((f) => f.direct_rate));
    }
    case "fabric_process":
    case "yarn_process": {
      if (!kg || !line.process_id) return null;
      const knittedOnly = (f: SampleRateBook["fabrics"][number]) => !f.is_direct;
      const pool = fabricsFor(book, line.source === "fabric_process" ? structure : null, knittedOnly);
      const named = pool.flatMap((f) => f.processes.filter((p) => p.process_id === line.process_id).map((p) => p.rate));
      if (named.length) return agreed(named);
      if (line.source !== "fabric_process") return null;
      const kind = ix.processes[line.process_id];
      if (kind?.is_knitting && !kind.is_dyeing) return agreed(pool.map((f) => f.knitting));
      if (kind?.is_dyeing && !kind.is_knitting) return agreed(pool.map((f) => f.dyeing));
      return null;
    }
    case "garment_process": {
      if (!line.process_id) return null;
      return agreed(book.embellishments.filter((e) => e.process_id === line.process_id).map((e) => e.rate));
    }
    case "cmt": {
      const own = line.item_id ? book.cmt.filter((c) => c.coordinate_id === line.item_id) : [];
      if (own.length) return agreed(own.map((c) => c.rate));
      return book.cmt.length === 1 ? book.cmt[0].rate : null;
    }
    default:
      return null;
  }
}

/**
 * The approved sample's rate for a budget line, or null. Never consulted for a
 * line that already has a rate — the caller asks only for blank boxes, and for
 * the "from sample" marker.
 */
export function sampleRateFor(line: SampleRateLine, ix: SampleRateIndex): SampleRate | null {
  if (!line.garment_order_id || line.rate_type !== "per_unit") return null;
  const all = ix.books[line.garment_order_id] ?? [];
  const style = up(line.style_ref_no);
  const books = style ? all.filter((b) => up(b.style_ref_no) === style) : all;
  if (books.length === 0) return null;
  const answers = books.map((b) => ({ rate: rateInBook(line, b.book, ix), label: b.book.label }));
  const rate = agreed(answers.map((a) => a.rate));
  if (rate == null) return null;
  const labels = [...new Set(answers.filter((a) => a.rate != null).map((a) => a.label))];
  return { rate, label: labels.length === 1 ? labels[0] : `${labels.length} approved samples` };
}

/**
 * The approved sample's CMT OPERATIONS for a CMT budget line — the breakup the
 * Budget prefills while the line has none. The piece is chosen exactly as the
 * CMT rate's: the one whose coordinate is the line's item, else the costing's
 * only piece; the line's style scope picks the samples. Every candidate must
 * give the SAME operations at the same rates, else none. A piece priced by a
 * flat CMT gives none — the flat rate default covers it.
 */
export function sampleCmtOpsFor(line: SampleRateLine, ix: SampleRateIndex): { ops: SampleCmtOp[]; label: string } | null {
  if (line.source !== "cmt" || !line.garment_order_id || line.rate_type !== "per_unit") return null;
  const all = ix.books[line.garment_order_id] ?? [];
  const style = up(line.style_ref_no);
  const books = style ? all.filter((b) => up(b.style_ref_no) === style) : all;
  const answers: { ops: SampleCmtOp[]; label: string }[] = [];
  for (const b of books) {
    const pieces = b.book.cmtOps ?? [];
    const own = line.item_id ? pieces.filter((p) => p.coordinate_id === line.item_id) : [];
    const pick = own.length ? own : pieces.length === 1 ? pieces : [];
    if (pick.length !== 1 || !pick[0].ops) continue;
    answers.push({ ops: pick[0].ops, label: b.book.label });
  }
  if (answers.length === 0) return null;
  const sig = (o: SampleCmtOp[]) => JSON.stringify([...o].sort((x, y) => x.cmt_process_id.localeCompare(y.cmt_process_id)));
  if (answers.some((a) => sig(a.ops) !== sig(answers[0].ops))) return null;
  const labels = [...new Set(answers.map((a) => a.label))];
  return { ops: answers[0].ops, label: labels.length === 1 ? labels[0] : `${labels.length} approved samples` };
}

/** Two answers about different orders, as one index (a second order picked). */
export function mergeSampleRates(a: SampleRateIndex, b: SampleRateIndex): SampleRateIndex {
  return {
    books: { ...a.books, ...b.books },
    kgUomIds: [...new Set([...a.kgUomIds, ...b.kgUomIds])],
    items: { ...a.items, ...b.items },
    processes: { ...a.processes, ...b.processes },
    consumption: { ...a.consumption, ...b.consumption },
  };
}

/** Does the line's rate box hold the sample's figure? (the marker) */
export function isSampleRate(rate: string, s: SampleRate | null): boolean {
  if (!s) return false;
  const n = num(rate);
  return n != null && r4(n) === r4(s.rate);
}
