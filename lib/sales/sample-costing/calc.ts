/**
 * Sample Costing — the arithmetic (doc/sample/sample-costing-specification.md
 * §3–§4). PURE: no React, no server import, so the live summary on screen, the
 * server's Submit decision (§5.2, margin floor) and the quotation PDF are the
 * SAME numbers — three readers, one engine, nothing to drift.
 *
 * The chain, per garment PIECE and per SIZE:
 *
 *   Yarn / KG          = typed, or Σ Mix % × Rate ÷ 100 over the Yarn Mix lines
 *   Fabric Price / KG  = (Yarn + Knitting + Dyeing + Finishing + Σ special processes)
 *                        × (1 + Process Loss % / 100)          — or the Direct Rate
 *   Grams              = typed, or L(cm) × W(cm) × GSM / 10 000 once all three are in
 *   Fabric cost        = Σ  Price/KG ÷ 1000 × grams        over the piece's components
 *                        No cutting allowance on the row (2026-10-17): the mill's loss is
 *                        already in Price/KG, and cutting waste is the Garment Rejection %
 *                        below — a 3 % here on top charged the same loss twice.
 *   Net cost           = Fabric + CMT + Print + Embroidery + Wash + Trims
 *                        + Testing & FOB + Bank charges
 *   Margin / Wastage / Overhead / Discount = Net × their %
 *   Gross cost (INR)   = Net + Wastage + Overhead + Σ Overhead charges  (UI/UX spec §3 rail)
 *   Price (INR)        = Gross cost + Margin − Discount ± Σ Price charges
 *                        Discount is DEDUCTED (client 2026-11-30, superseding 2026-10-26's
 *                        "make it plus"): typing a discount takes it off the price, so it
 *                        comes out of the margin earned — the effective margin and the
 *                        target solver read it that way (neither adds it back as a cost).
 *                                                             (= the costing spec's
 *                                                             "Gross Price", §4.1)
 *
 * EXTRA CHARGES (the "+ Add" rows of Overheads and Price & quote, 2026-10-08).
 * A row is a name, a kind and a value: FLAT is ₹ per piece, PERCENT is % of the
 * piece's NET cost (the base Wastage, Overhead, Margin and Discount already
 * use). An Overheads row is a cost and joins the gross cost; a Price row is a
 * surcharge (+) or a deduction (−) on the selling price and, like freight and
 * insurance, passes THROUGH the margin rather than being earned by it.
 *   Calc price         = (Price + Freight + Insurance) ÷ Exchange Rate
 *   Set price          = Σ over the pieces of a SET
 *
 * SIZES (0693). A component weight row names a SIZE — one of the style's own
 * ticked sizes (S, M, L …), stored by name — or none, meaning "every size": a
 * rib that is 40 g in every size is typed once, and a legacy row saved before
 * 0693 carries none. A row with no size adds to every size.
 *
 * SIZES LIVE IN THE FABRIC TAB ONLY (client 2026-10-17). The piece's fabric cost
 * is worked out per size and then AVERAGED — a simple mean, every size counting
 * once (S + M + L + XL ÷ 4): sample quantities are a handful of pieces, not a
 * ratio order. Everything downstream — CMT, trims, overheads, margin, price, the
 * quote and the approval floor — is costed ONCE on that average, so a summary
 * always holds exactly one group, `size: null`. Processing, trims and overheads
 * do not vary by size, and size columns on every tab were clutter. The Fabric
 * tab still shows each size's own figure: `fabricBySize`. Averaging the cost is
 * the same as costing the average grams, since cost is linear in grams.
 *
 * A BLANK IS NOT A ZERO where the figure is a price the operator owes us: a
 * missing exchange rate leaves the calc price `null` (shown as a dash and as a
 * problem), never a price divided by nothing or by an invented 1.
 */

/** Costing spec §5.2: a quoted price that earns less than this goes to the MD
 *  (the APPROVAL rule — server Submit and the approval engine read it). */
export const MARGIN_FLOOR_PCT = 20;
/**
 * UI/UX spec v2 §4.1 margin BADGES — a colour, not an approval rule:
 *   green  ≥ 22 %        meets the commercial target
 *   yellow 15 – 21.9 %   acceptable, flagged for management review
 *   red    < 15 %        low; the Quotation PDF waits for approval
 * (v1's 20 / 12 bands are superseded.) The 20 % approval floor sits inside
 * the yellow band: 20–21.9 % is "below target", 15–19.9 % also goes to the MD.
 */
export const MARGIN_TARGET_PCT = 22;
export const MARGIN_RED_BELOW_PCT = 15;
export type MarginHealth = "good" | "tight" | "poor";
export function marginHealth(pct: number | null): MarginHealth | null {
  if (pct == null) return null;
  return pct >= MARGIN_TARGET_PCT ? "good" : pct >= MARGIN_RED_BELOW_PCT ? "tight" : "poor";
}

// ---------------------------------------------------------------------------
// The shapes the engine reads. Strings, because they are the editor's own
// state — what the operator typed, blank included.
// ---------------------------------------------------------------------------
export type FabricProcessInput = { rate: string };
export type YarnMixInput = { mix_pct: string; rate: string };
export type FabricInput = {
  key: string;
  yarn_rate: string;
  /** The Yarn Mix breakdown (0690). When any line carries a Mix %, the yarn
   *  rate IS their weighted sum and `yarn_rate` is not read. */
  yarns: readonly YarnMixInput[];
  knitting_rate: string;
  dyeing_rate: string;
  finishing_rate: string;
  process_loss_pct: string;
  is_direct: boolean;
  direct_rate: string;
  processes: readonly FabricProcessInput[];
};
/** One CMT operation or Embellishment line picked from the Process master (0692). */
export type PieceLineInput = { kind: "cmt" | "embellishment"; rate: string };
export type PieceInput = {
  key: string;
  /** The flat CMT rate — counted only while `cmt_direct`. */
  cmt: string;
  cmt_direct: boolean;
  lines: readonly PieceLineInput[];
  testing_cost: string;
  bank_cost: string;
  /** 0736: Sampling cost ₹ / pc — flat, like Testing. Optional so older drafts read as 0. */
  sample_cost?: string;
};

/** CMT per piece: the Direct rate, or the sum of the CMT operation lines. */
export function pieceCmt(p: Pick<PieceInput, "cmt" | "cmt_direct" | "lines">): number {
  return p.cmt_direct ? z(p.cmt) : p.lines.filter((l) => l.kind === "cmt").reduce((s, l) => s + z(l.rate), 0);
}
/** Embellishment per piece: the sum of its Process-master lines. */
export function pieceEmbellishment(p: Pick<PieceInput, "lines">): number {
  return p.lines.filter((l) => l.kind === "embellishment").reduce((s, l) => s + z(l.rate), 0);
}
export type WeightInput = {
  piece_key: string;
  fabric_key: string | null;
  size_name: string | null;
  weight_g: string;
  length_cm: string;
  width_cm: string;
  gsm: string;
  /** The component's Wastage Allowance % (0690). STORED, NOT PRICED since
   *  2026-10-17 — cutting waste is the Garment Rejection % on the summary,
   *  so a per-row allowance counted it twice (240 g at ₹529.10 read ₹130.79,
   *  not ₹126.98). Rows saved before then still carry the old default 3. */
  wastage_pct: string;
};
/**
 * A trim line. `qty` is the CONSUMPTION per garment (units, or metres for a length
 * trim). Two ways to price it (Trims Consumption spec, 2026-10-08):
 *   Direct rate   (`is_direct` !== false, the default and every pre-0694 row):
 *                 cost = rate, the flat ₹ per piece. The grid renders ONLY the rate box in this
 *                 mode (user 2026-10-08, "dynamically show the fields"), so `qty` is not read.
 *   Package price (`is_direct` === false):
 *                 cost = (pack_price ÷ pack_size) × qty, a blank pack_size counting as 1
 *                 (a length trim: rate per metre × metres, pack size left blank).
 * Both sets stay in the draft when the switch is flipped; only the active set counts.
 */
export type TrimInput = {
  piece_key: string;
  qty: string;
  rate: string;
  is_direct?: boolean;
  pack_price?: string;
  pack_size?: string;
};
/** One "+ Add" row of Overheads (`section: "overhead"`) or Price & quote (`"price"`). */
export type ExtraChargeInput = {
  section: "overhead" | "price";
  kind: "flat" | "pct";
  value: string;
  /** Price rows only — an Overheads row is always a cost. */
  sign: "add" | "deduct";
};
export type TermsInput = {
  margin_pct: string;
  garment_waste_pct: string;
  overhead_pct: string;
  discount_pct: string;
  freight_per_pc: string;
  insurance_per_pc: string;
  exchange_rate: string;
};
export type CostingInput = {
  pieces: readonly PieceInput[];
  fabrics: readonly FabricInput[];
  weights: readonly WeightInput[];
  trims: readonly TrimInput[];
  terms: TermsInput;
  /** Quoted price per `quoteKey(piece, size)`. */
  quotes: Readonly<Record<string, string>>;
  /** The Overheads / Price & quote "+ Add" rows; absent = none. */
  extras?: readonly ExtraChargeInput[];
};

/** A typed number, or null for a blank / unreadable box. */
export function num(v: string | null | undefined): number | null {
  if (v == null) return null;
  const t = String(v).trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
const z = (v: string | null | undefined) => num(v) ?? 0;

/** What is wrong with a package-priced trim line, if anything. Never a NaN or an Infinity. */
export type TrimProblem = "pack_size" | "consumption" | null;

/**
 * ONE trim line's cost per piece — the single rule the screen, the server Submit and
 * the PDFs all read. An invalid line costs 0 and says why (`problem`), so Save can
 * refuse it instead of pricing a division by zero.
 */
export function trimCostPerPiece(t: Pick<TrimInput, "qty" | "rate" | "is_direct" | "pack_price" | "pack_size">): {
  cost: number;
  problem: TrimProblem;
} {
  if (t.is_direct !== false) return { cost: z(t.rate), problem: null };
  const price = num(t.pack_price);
  const size = num(t.pack_size);
  const qty = num(t.qty);
  if (size != null && size <= 0) return { cost: 0, problem: "pack_size" };
  if (price == null && size == null && qty == null) return { cost: 0, problem: null };
  if (qty == null) return { cost: 0, problem: "consumption" };
  return { cost: ((price ?? 0) / (size ?? 1)) * qty, problem: null };
}
const round = (v: number, dp: number) => {
  const f = 10 ** dp;
  return Math.round(v * f) / f;
};

/**
 * ONE extra charge in ₹ on a piece whose net cost is `net`: flat is the value
 * itself, percent is `value` % of net. SIGNED — a Price row set to Deduct is
 * negative; an Overheads row is never negative.
 */
export function extraChargeAmount(e: Pick<ExtraChargeInput, "section" | "kind" | "value" | "sign">, net: number): number {
  const v = z(e.value);
  const amt = e.kind === "pct" ? round((net * v) / 100, 4) : v;
  return e.section === "price" && e.sign === "deduct" ? -amt : amt;
}
/** Σ of one section's charges on a piece of net cost `net`. */
export function extrasOf(extras: readonly ExtraChargeInput[] | undefined, section: ExtraChargeInput["section"], net: number): number {
  return round((extras ?? []).filter((e) => e.section === section).reduce((t, e) => t + extraChargeAmount(e, net), 0), 4);
}

/** The key a quoted price is stored under — one per piece × size name (null = All sizes). */
export const quoteKey = (pieceKey: string, size: string | null) => `${pieceKey}|${size ?? ""}`;

// ---------------------------------------------------------------------------
// §3.1 Fabric rate derivation
// ---------------------------------------------------------------------------
export function processTotal(f: Pick<FabricInput, "processes">): number {
  return f.processes.reduce((t, p) => t + z(p.rate), 0);
}

/** Σ Mix % over the yarn lines — a blend should add to 100. */
export function yarnMixTotal(f: Pick<FabricInput, "yarns">): number {
  return round(f.yarns.reduce((t, y) => t + z(y.mix_pct), 0), 2);
}
/** True once the Yarn Mix carries any Mix % — the yarn rate is then derived. */
export const hasYarnMix = (f: Pick<FabricInput, "yarns">) => f.yarns.some((y) => num(y.mix_pct) != null);

/** Yarn / KG: the weighted mix when there is one, else the typed rate. */
export function yarnRateOf(f: Pick<FabricInput, "yarns" | "yarn_rate">): number {
  if (hasYarnMix(f)) return round(f.yarns.reduce((t, y) => t + (z(y.mix_pct) * z(y.rate)) / 100, 0), 4);
  return z(f.yarn_rate);
}

/** Yarn + Knitting + Dyeing + Finishing + special processing. */
export function fabricSubtotal(f: FabricInput): number {
  return yarnRateOf(f) + z(f.knitting_rate) + z(f.dyeing_rate) + z(f.finishing_rate) + processTotal(f);
}

/**
 * Price per KG, or null while nothing that prices the fabric has been typed.
 * A direct rate (finished fabric bought from a mill) replaces the derivation
 * whole — loss included, because a mill's price is for finished fabric.
 */
export function fabricPricePerKg(f: FabricInput): number | null {
  if (f.is_direct) {
    const d = num(f.direct_rate);
    return d != null && d > 0 ? d : null;
  }
  const sub = fabricSubtotal(f);
  if (sub <= 0) return null;
  return round(sub * (1 + z(f.process_loss_pct) / 100), 4);
}

// ---------------------------------------------------------------------------
// §3.2 Component consumption
// ---------------------------------------------------------------------------
/** The dimensional calc applies once Length, Width and GSM are all in. */
export function dimensionalGrams(w: Pick<WeightInput, "length_cm" | "width_cm" | "gsm">): number | null {
  const l = num(w.length_cm);
  const wd = num(w.width_cm);
  const g = num(w.gsm);
  if (l == null || wd == null || g == null || l <= 0 || wd <= 0 || g <= 0) return null;
  return round((l * wd * g) / 10000, 2);
}

/** Grams for a row: the dimensional figure when it applies, else the typed one. */
export function gramsOf(w: WeightInput): number | null {
  const d = dimensionalGrams(w);
  if (d != null) return d;
  const t = num(w.weight_g);
  return t != null && t > 0 ? t : null;
}

/** Cost of one component row, or null while its fabric or weight is missing. */
export function componentCost(w: WeightInput, fabrics: readonly FabricInput[]): number | null {
  const f = fabrics.find((x) => x.key === w.fabric_key);
  const price = f ? fabricPricePerKg(f) : null;
  const grams = gramsOf(w);
  if (price == null || grams == null) return null;
  return round((price / 1000) * grams, 4);
}

/** The sizes the Fabric tab is entered in, in first-use order; [null] = all sizes. */
export function sizesOf(weights: readonly WeightInput[]): (string | null)[] {
  const seen: string[] = [];
  for (const w of weights) if (w.size_name && !seen.includes(w.size_name)) seen.push(w.size_name);
  return seen.length ? seen : [null];
}

/** One piece's fabric cost in one size: Σ its rows of that size plus its every-size rows. */
function pieceFabricIn(input: Pick<CostingInput, "weights" | "fabrics">, pieceKey: string, size: string | null): number {
  return round(
    input.weights
      .filter((w) => w.piece_key === pieceKey && (w.size_name == null || w.size_name === size))
      .reduce((s, w) => s + (componentCost(w, input.fabrics) ?? 0), 0),
    4,
  );
}

/** A piece's fabric cost averaged over the sheet's sizes — what every later tab is costed on. */
export function pieceFabricAvg(input: Pick<CostingInput, "weights" | "fabrics">, pieceKey: string): number {
  const sizes = sizesOf(input.weights);
  return round(sizes.reduce((t, s) => t + pieceFabricIn(input, pieceKey, s), 0) / sizes.length, 4);
}

/**
 * The Fabric tab's per-size row: each size's fabric cost for the piece (or the set),
 * in `sizesOf` order. Nothing after the Fabric tab reads it — they read the average.
 */
export function fabricBySize(input: Pick<CostingInput, "weights" | "fabrics" | "pieces">): { size: string | null; fabric: number }[] {
  return sizesOf(input.weights).map((size) => ({
    size,
    fabric: round(input.pieces.reduce((t, p) => t + pieceFabricIn(input, p.key, size), 0), 4),
  }));
}

// ---------------------------------------------------------------------------
// §4 The commercial summary
// ---------------------------------------------------------------------------
export type PieceFigures = {
  pieceKey: string;
  size: string | null;
  fabric: number;
  cmt: number;
  /** Print + Embroidery + Wash — the garment processing of §3.3. */
  process: number;
  trims: number;
  /** Testing & FOB + Bank charges + Sampling cost. */
  other: number;
  net: number;
  margin: number;
  wastage: number;
  overhead: number;
  /** Σ of the Overheads "+ Add" rows (₹, per piece). */
  extraOverhead: number;
  discount: number;
  /** Σ of the Price & quote "+ Add" rows, signed: surcharges minus deductions. */
  priceAdj: number;
  /** Net + Wastage + Overhead + extra overheads — what the piece COSTS before any margin. */
  grossCost: number;
  /** The INR selling price: Gross cost + Margin − Discount. */
  gross: number;
  /** In the target currency; null while the exchange rate is missing. */
  calc: number | null;
  quoted: number | null;
  /** quoted − calc, and as a % of calc. Null without both. */
  delta: number | null;
  deltaPct: number | null;
  /**
   * The margin the QUOTED price actually earns, % of net — what the floor is
   * tested against. With no quoted price it is the calc price's, i.e. the
   * typed Margin %. Null when net is 0 or the rate is missing.
   */
  effectiveMarginPct: number | null;
};

export type GroupFigures = {
  size: string | null;
  pieces: PieceFigures[];
  /** The set (or the one piece) — every money figure summed over the pieces. */
  total: Omit<PieceFigures, "pieceKey" | "size" | "effectiveMarginPct" | "deltaPct"> & {
    deltaPct: number | null;
    effectiveMarginPct: number | null;
  };
};

export type CostingSummary = {
  groups: GroupFigures[];
  /** The lowest effective margin across every piece × group; null if none computable. */
  lowestMarginPct: number | null;
  /** Spec §5.2 — true when any quote earns under MARGIN_FLOOR_PCT. */
  belowFloor: boolean;
};

function sumOrNull(xs: (number | null)[]): number | null {
  if (xs.some((x) => x == null)) return null;
  return round(xs.reduce<number>((t, x) => t + (x ?? 0), 0), 4);
}

/** The price a blank Quoted stands for: Calculated rounded to the cent (user 2026-10-22) —
 *  what the buyer's quotation offers (`offered`, quotation.ts) and what the Quoted box shows
 *  faint. DISPLAY ONLY: the margin floor stays on the exact Calculated price, because spec
 *  §4.2 (check-sample-costing vectors) holds that with no quote the margin IS the typed
 *  Margin % — rounding to the cent moved a 2.14 FOB's 25 % to 25.14 %. */
export const offeredPrice = (quoted: number | null, calc: number | null): number | null =>
  quoted ?? (calc == null ? null : round(calc, 2));

function effectiveMargin(
  quotedOrCalc: number | null,
  net: number,
  costAdds: number,
  freight: number,
  insurance: number,
  rate: number | null,
): number | null {
  if (quotedOrCalc == null || rate == null || rate <= 0 || net <= 0) return null;
  const priceFromQuote = quotedOrCalc * rate - freight - insurance;
  // The discount is already off the price (2026-11-30), so it is not a cost here: the
  // margin earned is what the price leaves over net and the costs on it.
  return round(((priceFromQuote - net - costAdds) / net) * 100, 2);
}

/** Every figure the summary rail, the quotation matrix and Submit read. */
export function costingSummary(input: CostingInput): CostingSummary {
  const t = input.terms;
  const marginPct = z(t.margin_pct);
  const wastePct = z(t.garment_waste_pct);
  const overheadPct = z(t.overhead_pct);
  const discPct = z(t.discount_pct);
  const freight = z(t.freight_per_pc);
  const insurance = z(t.insurance_per_pc);
  const rateRaw = num(t.exchange_rate);
  const rate = rateRaw != null && rateRaw > 0 ? rateRaw : null;

  // One group, costed on each piece's AVERAGE fabric cost across the sizes (see SIZES above).
  const size = null;
  const group = ((): GroupFigures => {
    const pieces = input.pieces.map((p): PieceFigures => {
      const fabric = pieceFabricAvg(input, p.key);
      const trims = round(
        input.trims.filter((x) => x.piece_key === p.key).reduce((s, x) => s + trimCostPerPiece(x).cost, 0),
        4,
      );
      const cmt = pieceCmt(p);
      const process = pieceEmbellishment(p);
      const other = z(p.testing_cost) + z(p.bank_cost) + z(p.sample_cost);
      const net = round(fabric + cmt + process + trims + other, 4);
      const margin = round((net * marginPct) / 100, 4);
      const wastage = round((net * wastePct) / 100, 4);
      const overhead = round((net * overheadPct) / 100, 4);
      const discount = round((net * discPct) / 100, 4);
      const extraOverhead = extrasOf(input.extras, "overhead", net);
      const priceAdj = extrasOf(input.extras, "price", net);
      const grossCost = round(net + wastage + overhead + extraOverhead, 4);
      const gross = round(grossCost + margin - discount + priceAdj, 4);
      const calc = rate ? round((gross + freight + insurance) / rate, 4) : null;
      const quoted = num(input.quotes[quoteKey(p.key, size)]);
      const delta = quoted != null && calc != null ? round(quoted - calc, 4) : null;
      const deltaPct = delta != null && calc ? round((delta / calc) * 100, 2) : null;
      return {
        pieceKey: p.key,
        size,
        fabric,
        cmt,
        process,
        trims,
        other,
        net,
        margin,
        wastage,
        overhead,
        extraOverhead,
        discount,
        priceAdj,
        grossCost,
        gross,
        calc,
        quoted,
        delta,
        deltaPct,
        // A price charge passes through the margin like freight and insurance do.
        effectiveMarginPct: effectiveMargin(quoted ?? calc, net, wastage + overhead + extraOverhead, freight + priceAdj, insurance, rate),
      };
    });

    const sum = (
      k: "fabric" | "cmt" | "process" | "trims" | "other" | "net" | "margin" | "wastage" | "overhead" | "extraOverhead" | "discount" | "priceAdj" | "grossCost" | "gross",
    ) =>
      round(pieces.reduce((s, x) => s + x[k], 0), 4);
    const calc = sumOrNull(pieces.map((x) => x.calc));
    const quoted = sumOrNull(pieces.map((x) => x.quoted));
    const delta = quoted != null && calc != null ? round(quoted - calc, 4) : null;
    const net = sum("net");
    const wastage = sum("wastage");
    const overhead = sum("overhead");
    const extraOverhead = sum("extraOverhead");
    const priceAdj = sum("priceAdj");
    const discount = sum("discount");
    const n = pieces.length;
    return {
      size,
      pieces,
      total: {
        fabric: sum("fabric"),
        cmt: sum("cmt"),
        process: sum("process"),
        trims: sum("trims"),
        other: sum("other"),
        net,
        margin: sum("margin"),
        wastage,
        overhead,
        extraOverhead,
        discount,
        priceAdj,
        grossCost: sum("grossCost"),
        gross: sum("gross"),
        calc,
        quoted,
        delta,
        deltaPct: delta != null && calc ? round((delta / calc) * 100, 2) : null,
        // Freight and insurance are per PIECE, so a set carries them n times.
        effectiveMarginPct: effectiveMargin(quoted ?? calc, net, wastage + overhead + extraOverhead, freight * n + priceAdj, insurance * n, rate),
      },
    };
  })();
  const groups = [group];

  const margins = groups.flatMap((g) => g.pieces.map((p) => p.effectiveMarginPct)).filter((m): m is number => m != null);
  const lowestMarginPct = margins.length ? Math.min(...margins) : null;
  return {
    groups,
    lowestMarginPct,
    belowFloor: lowestMarginPct != null && lowestMarginPct < MARGIN_FLOOR_PCT,
  };
}

// ---------------------------------------------------------------------------
// WORK BACK FROM THE BUYER'S TARGET (UX plan P2.4). The buyer names a price
// first; this answers "what margin does it leave, and how much cost has to
// come out to reach the floor?" — read-only, it never edits a figure.
// ---------------------------------------------------------------------------
/** KG of fabric one piece (or set) consumes in a size — the grams `componentCost` prices.
 *  `null` on a sheet entered in sizes is the AVERAGE over them, matching the costing. */
export function fabricKgFor(weights: readonly WeightInput[], size: string | null): number {
  const kgIn = (sz: string | null) =>
    weights.filter((w) => w.size_name == null || w.size_name === sz).reduce((t, w) => t + (gramsOf(w) ?? 0) / 1000, 0);
  if (size != null) return round(kgIn(size), 4);
  const sizes = sizesOf(weights);
  return round(sizes.reduce((t, sz) => t + kgIn(sz), 0) / sizes.length, 4);
}

export type TargetSolve = {
  /** The margin the target price leaves, % of net. */
  marginPct: number;
  clearsFloor: boolean;
  /** ₹ of net cost per piece / set to remove to reach MARGIN_FLOOR_PCT; 0 when it clears. */
  costCut: number;
  /** The same cut expressed on the fabric, ₹ per KG; null without fabric. */
  perKgFabric: number | null;
};

/**
 * `total` is a group's (or a set's) figures, `pieces` how many garment pieces
 * the price covers (freight and insurance are per piece).
 *
 *   target INR      = target × rate − freight × n − insurance × n
 *   margin %        = (target INR − net − wastage − overhead) ÷ net   (the margin EARNED —
 *                     a discount is taken off the price, so it is not a cost to add back)
 *   net that clears = target INR ÷ (1 + wastage% + overhead% + floor%)
 *   cost cut        = net − net that clears
 */
/**
 * THE TARGET IN RUPEES, AND WHAT RIDES ON NET (shared by `solveTarget` and
 * `targetLevers`, so the two can never price a target differently). A price P in the
 * quoted currency covers:  net × (load + margin%)  =  P × rate − pass-throughs,
 * where `load` is 1 + wastage% + overhead% + the percent extras, and
 * the pass-throughs are freight, insurance and the flat extras.
 */
export function targetBasis(
  terms: TermsInput,
  target: number,
  pieces: number,
  extras?: readonly ExtraChargeInput[],
): { targetInr: number; load: number; rate: number } | null {
  const rate = num(terms.exchange_rate);
  if (rate == null || rate <= 0 || !(target > 0)) return null;
  const n = Math.max(1, pieces);
  // Extra charges: a flat row is ₹ per piece (n of them), a percent row rides on net.
  // Overheads rows are costs; Price rows pass through the margin like freight does.
  let ohFlat = 0;
  let ohPct = 0;
  let priceFlat = 0;
  let pricePct = 0;
  for (const e of extras ?? []) {
    const v = e.section === "price" && e.sign === "deduct" ? -z(e.value) : z(e.value);
    if (e.section === "overhead") (e.kind === "pct" ? (ohPct += v / 100) : (ohFlat += v * n));
    else (e.kind === "pct" ? (pricePct += v / 100) : (priceFlat += v * n));
  }
  const targetInr = target * rate - z(terms.freight_per_pc) * n - z(terms.insurance_per_pc) * n - priceFlat - ohFlat;
  const w = z(terms.garment_waste_pct) / 100;
  const o = z(terms.overhead_pct) / 100;
  // No discount term (2026-11-30): a discount is off the price, so it is not part of what
  // the price must cover — the margin the target leaves is the margin earned.
  return { targetInr, load: 1 + w + o + ohPct + pricePct, rate };
}

export function solveTarget(
  total: { net: number },
  terms: TermsInput,
  target: number,
  pieces: number,
  fabricKg: number,
  extras?: readonly ExtraChargeInput[],
): TargetSolve | null {
  const basis = targetBasis(terms, target, pieces, extras);
  if (!basis || total.net <= 0) return null;
  const { targetInr, load } = basis;
  const marginPct = round(((targetInr - total.net * load) / total.net) * 100, 2);
  const netThatClears = targetInr / (load + MARGIN_FLOOR_PCT / 100);
  const costCut = round(Math.max(0, total.net - netThatClears), 2);
  return {
    marginPct,
    clearsFloor: marginPct >= MARGIN_FLOOR_PCT,
    costCut,
    perKgFabric: fabricKg > 0 ? round(costCut / fabricKg, 2) : null,
  };
}

export type TargetImpact = {
  /** The margin the CALCULATED price earns, % of net — the baseline the target is read against. */
  calcMarginPct: number;
  /** Target margin − calc margin, in percentage points (4.719 → 4.75 at 30 % ≈ +0.23). */
  marginShiftPts: number;
  /** ₹ gained (+) or given away (−) per piece / set by quoting the target instead of the calc price. */
  inrPerUnit: number;
  /** What one cent (0.01 of the currency) is worth in rupees per piece / set. */
  perCentInr: number;
  /** …and in margin points. */
  perCentMarginPts: number;
};

/**
 * THE NEGOTIATION READ-OUT (client 2026-10-14: "every cent fluctuation"). The
 * buyer's target against the calculated price, in the two words a planner
 * negotiates in — margin points and rupees. Read-only: nothing here edits a
 * cost, so the INR baseline is never touched by trying a price.
 *
 *   ₹ per unit      = (target − calc) × rate
 *   ₹ per cent      = 0.01 × rate
 *   points per cent = ₹ per cent ÷ net × 100
 *
 * Both margins come from `solveTarget`, so the shift is measured with the same
 * freight / insurance / extras arithmetic the floor test uses.
 */
export function targetImpact(
  total: { net: number; calc: number | null },
  terms: TermsInput,
  target: number,
  pieces: number,
  extras?: readonly ExtraChargeInput[],
): TargetImpact | null {
  const rate = num(terms.exchange_rate);
  if (total.calc == null || rate == null || rate <= 0) return null;
  const atCalc = solveTarget(total, terms, total.calc, pieces, 0, extras);
  const atTarget = solveTarget(total, terms, target, pieces, 0, extras);
  if (!atCalc || !atTarget) return null;
  const perCentInr = round(0.01 * rate, 4);
  return {
    calcMarginPct: atCalc.marginPct,
    marginShiftPts: round(atTarget.marginPct - atCalc.marginPct, 2),
    inrPerUnit: round((target - total.calc) * rate, 2),
    perCentInr,
    perCentMarginPts: round((perCentInr / total.net) * 100, 3),
  };
}
