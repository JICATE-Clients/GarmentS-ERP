/**
 * Sample ▸ Sample Costing — editable shapes, the save rules and the wire schema
 * (doc/sample/sample-costing-specification.md; data model 0688 / 0689).
 *
 * PURE ON PURPOSE (no server-only import): the screen, the Save button and the
 * server action read the SAME `costingProblems`, and the server action builds
 * the stored payload with the SAME `toCostingPayload` the arithmetic was shown
 * from — "one declaration, several enforcers" (AGENTS.md "Mandatory fields").
 *
 * The server receives the DRAFT, not a payload. It re-checks the rules and
 * computes the summary snapshot itself, so a figure the client could tamper
 * with never decides whether a costing goes to the MD.
 */
import { z } from "zod";
import { capsTextNullable } from "@/lib/validation/formats";
import {
  MARGIN_FLOOR_PCT,
  costingSummary,
  fabricPricePerKg,
  gramsOf,
  hasYarnMix,
  num,
  yarnMixTotal,
  quoteKey,
  trimCostPerPiece,
  type CostingInput,
  type ExtraChargeInput,
  type CostingSummary,
} from "./calc";

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------
export const SHIP_MODES = [
  { value: "sea", label: "Sea Freight" },
  { value: "air", label: "Air Freight" },
] as const;
export type ShipMode = (typeof SHIP_MODES)[number]["value"];

export type CostingStatus = "draft" | "submitted" | "approved" | "rejected" | "superseded";

/** Spec §2: version 1 is "Original (Rev 0)", version 2 "Rev 1", … */
export const revisionLabel = (version: number) => (version <= 1 ? "Original (Rev 0)" : `Rev ${version - 1}`);
export const revisionShort = (version: number) => `Rev ${Math.max(0, version - 1)}`;

/**
 * What a status is called on screen — THE BUYER'S DECISION, not the MD's (0725,
 * spec v8 §8.1 / §9, user 2026-10-14: "the costing is created and handled
 * directly by the MD"). `submitted` is "submitted to the buyer": the quote is
 * out and being negotiated by email. `approved` / `rejected` are the buyer's
 * answer, recorded by the merchandiser. Until 0725 these read With MD / Rework.
 */
export const STATUS_LABEL: Record<CostingStatus, string> = {
  draft: "Draft",
  submitted: "Under Progress",
  approved: "Approved",
  rejected: "Rejected",
  superseded: "Superseded",
};

/**
 * A sheet is the operator's to change in these two states (0725): a Draft, and
 * an Under Progress quote — counter-offers are typed straight onto it during the
 * email negotiation. Approved / Rejected are the buyer's answer; Revise opens
 * the next version instead. (0688–0724: Draft and Rework.)
 */
export const isEditableStatus = (s: CostingStatus) => s === "draft" || s === "submitted";
/** Only a sheet never sent to the buyer may be deleted — a sent quote is a record of what was offered. */
/** A Draft, or an Under Progress one (`submitted`, client 2026-11-30: "allow deletion of
 *  Under Progress costings"). Approved and Rejected are the buyer's answer — revise those. */
export const isDeletableStatus = (s: CostingStatus) => s === "draft" || s === "submitted";
/** Revise (version + 1) is offered from these three (0725 `save_sample_costing`). */
export const isRevisableStatus = (s: CostingStatus) => s === "submitted" || s === "approved" || s === "rejected";

// ---------------------------------------------------------------------------
// The editor's state
// ---------------------------------------------------------------------------
export type CostingHeaderDraft = {
  /** Which screen the sheet is costed on (0941): the one-screen Direct costing, or the
   *  Calculated tabs with the yarn + process build-up. */
  costing_mode: "direct" | "calculated";
  opportunity_id: string | null;
  style_id: string | null;
  costing_date: string;
  currency_code: string | null;
  exchange_rate: string;
  margin_pct: string;
  garment_waste_pct: string;
  /** Overhead % (0690, UI/UX spec §4.5) — net × % into the gross cost. */
  overhead_pct: string;
  discount_pct: string;
  ship_mode: string;
  freight_per_pc: string;
  insurance_per_pc: string;
  /** 0701. What the buyer says they will pay, in the costing's currency — held beside
   *  the quote so the sheet can print the gap. Optional; blank = none given. */
  buyer_target_price: string;
  /** 0701. The agent's commission, % of the price. Optional; blank counts as 0. It rides
   *  on the price as a Price & quote percent row (see `costingInputOf`). */
  commission_pct: string;
  notes: string;
};

export type PieceDraft = {
  key: string;
  piece_name: string;
  coordinate_id: string | null;
  /** The flat CMT rate — read only while `cmt_direct` is ticked (0692). */
  cmt: string;
  /** Direct rate ticked = the flat `cmt`; unticked = the CMT operation lines. */
  cmt_direct: boolean;
  /** CMT operations (from the CMT Process master, 0735) and Embellishments
   *  (from the Process master by `processes.garment_kind`, 0691). `process_id`
   *  holds whichever master's id the line's kind names. The old fixed Print /
   *  Embroidery / Wash columns are no longer written or read. */
  lines: PieceLineDraft[];
  testing_cost: string;
  bank_cost: string;
  /** 0736: Sampling cost ₹ / pc. Optional: a draft from before it reads as blank. */
  sample_cost?: string;
};

export type PieceLineKind = "cmt" | "embellishment";
export type PieceLineDraft = { key: string; kind: PieceLineKind; process_id: string | null; process_name: string; rate: string };

export type FabricProcessDraft = { key: string; process_id: string | null; process_name: string; rate: string };

/** One line of a fabric's Yarn Mix (0690): which yarn, its share, its rate. */
export type YarnMixDraft = { key: string; item_id: string | null; yarn_name: string; mix_pct: string; rate: string };

export type FabricDraft = {
  key: string;
  fabric_id: string | null;
  quality: string;
  yarn_rate: string;
  yarns: YarnMixDraft[];
  knitting_rate: string;
  dyeing_rate: string;
  finishing_rate: string;
  process_loss_pct: string;
  is_direct: boolean;
  direct_rate: string;
  processes: FabricProcessDraft[];
};

export type WeightDraft = {
  key: string;
  piece_key: string;
  fabric_key: string | null;
  /** Every component this line weighs together (0699) — Body + Sleeve in one
   *  figure. The first is stored as `component_id` too, for older readers. */
  component_ids: string[];
  /** The style size this row weighs, by name (0693); null = a legacy "every size" row. */
  size_name: string | null;
  weight_g: string;
  length_cm: string;
  width_cm: string;
  gsm: string;
  /** Wastage Allowance % (0690). Stored, not priced since 2026-10-17 — see calc.ts `WeightInput`. */
  wastage_pct: string;
};

export type TrimDraft = {
  key: string;
  piece_key: string;
  item_id: string | null;
  description: string;
  /** CONSUMPTION per garment — units, or metres for a length trim (the 0688 `qty`).
   *  Rendered and counted only while Direct rate is OFF. */
  qty: string;
  /** The Direct rate, flat ₹ per piece. Rendered and counted only while Direct rate is ON. */
  rate: string;
  /** 0694. Ticked = the Direct rate; unticked = Package price ÷ Pack size × consumption.
   *  The factory stamps true and `isBlankTrim` never tests it, so an untouched row stays blank. */
  is_direct: boolean;
  /** Purchase price of one box / cone / gross / metre. */
  pack_price: string;
  /** Pieces or garments one pack covers; blank counts as 1. */
  pack_size: string;
};

/**
 * One "+ Add" row of Overheads (`section: "overhead"`) or Price & quote
 * (`"price"`): a name, FLAT ₹ per piece or PERCENT of net, a value, and — on a
 * price row only — whether it is added to the price or deducted from it.
 * The factory stamps `kind: "flat"` and `sign: "add"`, which `isBlankExtra`
 * never reads, so an untouched seeded row saves nothing.
 */
export type ExtraChargeDraft = ExtraChargeInput & { key: string; name: string };
export const isBlankExtra = (e: ExtraChargeDraft) => !filled(e.name) && !filled(e.value);

export type CostingDraft = {
  header: CostingHeaderDraft;
  pieces: PieceDraft[];
  fabrics: FabricDraft[];
  weights: WeightDraft[];
  trims: TrimDraft[];
  /** Quoted price per `quoteKey(piece.key, null)` — one per piece, for every size. */
  quotes: Record<string, string>;
  /** The Overheads and Price & quote "+ Add" rows (0695). */
  extras: ExtraChargeDraft[];
};

/** One saved sheet, as the editor opens it. */
export type CostingRecord = {
  id: string;
  code: string | null;
  version: number;
  status: CostingStatus;
  is_draft: boolean;
  parent_id: string | null;
  decision_remark: string | null;
  draft: CostingDraft;
};

/** Every revision of one Costing No, oldest first — the header's Revision list. */
export type RevisionRow = {
  id: string;
  version: number;
  status: CostingStatus;
  /** The quoted (set) price that revision carried — the ribbon's price line. */
  target_fob: number | null;
  currency_code: string | null;
  /* The rest of `RevisionSource` (revision-history.ts): the editor's Revisions tab
     draws the same history table the Reports page does, so it needs the same row.
     Without these the editor built its sheet with NO history and the tab always
     read "This is the first revision" (2026-11-03). */
  is_draft: boolean | null;
  costing_date: string | null;
  computed_fob: number | null;
  profit_loss_pct: number | null;
};

/** A row of the list. */
export type CostingListRow = {
  id: string;
  code: string | null;
  version: number;
  status: CostingStatus;
  is_draft: boolean;
  costing_date: string | null;
  opportunity_id: string;
  enquiry_no: string | null;
  customer_name: string | null;
  style_id: string | null;
  sample_no: string | null;
  style_name: string | null;
  /** The style's cover picture in `sample-docs` (★, else first sketch, else first picture) — the list's thumbnail. */
  cover_path?: string | null;
  currency_code: string | null;
  computed_fob: number | null;
  target_fob: number | null;
  profit_loss_pct: number | null;
  /** The buyer's reason on a Rejected costing / their confirmation on an Approved one (0725). */
  decision_remark?: string | null;
  created_at: string;
  created_by: string | null;
  /** A saved sample style with NO costing yet (user 2026-10-12: "created
   *  sample entry, why not listing in sample costing?"). Listed as "Not
   *  costed" so the list shows what is waiting; `id` is `await:<style id>`
   *  and there is no sheet to open, report or delete. */
  awaiting?: true;
};

// ---------------------------------------------------------------------------
// Blank rows — the save side drops them (AGENTS.md "THE SEEDED ROW IS SAVED
// UNLESS THE SAVE SIDE DROPS IT"). Only what the operator TYPES is tested: the
// piece a factory stamps on a row is not evidence of anything.
// ---------------------------------------------------------------------------
const filled = (v: string | null | undefined) => (v ?? "").trim() !== "";

export const isBlankFabric = (f: FabricDraft) =>
  !f.fabric_id &&
  !filled(f.quality) &&
  !filled(f.yarn_rate) &&
  !filled(f.knitting_rate) &&
  !filled(f.dyeing_rate) &&
  !filled(f.finishing_rate) &&
  !filled(f.process_loss_pct) &&
  !filled(f.direct_rate) &&
  !f.processes.some((p) => !isBlankProcess(p)) &&
  !f.yarns.some((y) => !isBlankYarn(y));

/** A CMT / Embellishment line is real once a process is picked or a rate typed — the factory stamps only its kind. */
export const isBlankPieceLine = (l: PieceLineDraft) => !l.process_id && !filled(l.process_name) && !filled(l.rate);

export const isBlankProcess = (p: FabricProcessDraft) => !p.process_id && !filled(p.process_name) && !filled(p.rate);
export const isBlankYarn = (y: YarnMixDraft) => !y.item_id && !filled(y.yarn_name) && !filled(y.mix_pct) && !filled(y.rate);

/**
 * NOT `wastage_pct`: rows saved before 2026-10-17 carry the old factory
 * default of 3 %, and the column is no longer typed or priced, so testing it
 * would make an untouched row look typed — the constant-`true` clause AGENTS.md
 * "THE SEEDED ROW IS SAVED UNLESS THE SAVE SIDE DROPS IT" warns about. A row is
 * real once the operator types something they have to type.
 *
 * NOT `size_name` either (0693): the sizes are COLUMNS the operator chose, and
 * every line of the sheet is written once per column, so a size on a row says
 * nothing about whether anything was typed on it.
 */
export const isBlankWeight = (w: WeightDraft) =>
  !w.fabric_key &&
  w.component_ids.length === 0 &&
  !filled(w.weight_g) &&
  !filled(w.length_cm) &&
  !filled(w.width_cm) &&
  !filled(w.gsm);

/**
 * "DIRECT RATE" — THE FIRST ROW OF THE DIRECT TRIMS TABLE (client 2026-11-30): a price
 * typed straight in, with no item picked. It is ONE ordinary trim line under this name —
 * no item, `is_direct`, the typed figure as its rate — so the pricing, the save, the
 * reports and every revision read it with no new column, and it adds to any trim lines
 * listed under it.
 */
export const TRIMS_LUMP_NAME = "TRIMS (DIRECT RATE)";
/**
 * "DIRECT RATE" — THE FIRST ROW OF THE DIRECT CMT OPERATIONS TABLE (client 2026-11-30): one
 * CMT line under this name, no operation picked, the typed figure as its rate; it adds to
 * the operations under it. A sheet's old flat CMT rate lands here too (`toPerOperation`).
 */
export const CMT_LUMP_NAME = "CMT (DIRECT RATE)";
export const isCmtLump = (l: Pick<PieceLineDraft, "kind" | "process_id" | "process_name">) =>
  l.kind === "cmt" && !l.process_id && l.process_name.trim().toUpperCase() === CMT_LUMP_NAME;
export const isTrimsLump = (t: Pick<TrimDraft, "item_id" | "description">) =>
  !t.item_id && t.description.trim().toUpperCase() === TRIMS_LUMP_NAME;

/**
 * DOES A DIRECT SHEET STILL HOLD A TYPED CMT / TRIMS FIGURE WITH NOTHING ITEMISED UNDER
 * IT? (client 2026-12-01: on a Direct costing, Trims and CMT are typed as one figure each in
 * Price build, and saving offers an optional breakup.) True when the Direct Rate line of
 * either carries a rate and no other line of that kind exists — the moment the breakup
 * sheet is worth offering. A Calculated sheet never asks.
 */
export function directBreakupMissing(d: Pick<CostingDraft, "header" | "trims" | "pieces">): boolean {
  if (d.header.costing_mode !== "direct") return false;
  const rated = (v: string) => Number(v) > 0;
  const trimLump = d.trims.find(isTrimsLump);
  const trimLines = d.trims.filter((t) => !isTrimsLump(t) && !isBlankTrim(t)).length;
  const cmt = d.pieces.flatMap((p) => p.lines).filter((l) => l.kind === "cmt");
  const cmtLump = cmt.find(isCmtLump);
  const cmtLines = cmt.filter((l) => !isCmtLump(l) && !isBlankPieceLine(l)).length;
  return (!!trimLump && rated(trimLump.rate) && !trimLines) || (!!cmtLump && rated(cmtLump.rate) && !cmtLines);
}

export const isBlankTrim = (t: TrimDraft) =>
  !t.item_id && !filled(t.description) && !filled(t.qty) && !filled(t.rate) && !filled(t.pack_price) && !filled(t.pack_size);

/** The drafts the arithmetic and the payload read — blanks dropped. */
export function liveRows(d: CostingDraft) {
  const fabrics = d.fabrics
    .filter((f) => !isBlankFabric(f))
    .map((f) => ({ ...f, processes: f.processes.filter((p) => !isBlankProcess(p)), yarns: f.yarns.filter((y) => !isBlankYarn(y)) }));
  return {
    fabrics,
    weights: d.weights.filter((w) => !isBlankWeight(w)),
    trims: d.trims.filter((t) => !isBlankTrim(t)),
    extras: (d.extras ?? []).filter((e) => !isBlankExtra(e)),
  };
}

/** The engine's input, from the editor's state. */
export function costingInputOf(d: CostingDraft): CostingInput {
  const live = liveRows(d);
  return {
    pieces: d.pieces.map((p) => ({ ...p, lines: p.lines.filter((l) => !isBlankPieceLine(l)) })),
    fabrics: live.fabrics,
    weights: live.weights,
    trims: live.trims,
    terms: d.header,
    quotes: d.quotes,
    // COMMISSION IS A PRICE-SIDE PERCENT, so it is fed to the engine as the row it already
    // knows how to price — calc.ts stays exactly as it was. Blank / 0 adds nothing.
    extras: (Number(d.header.commission_pct) || 0) > 0 ? [...live.extras, { key: "commission", name: "Commission", section: "price", kind: "pct", value: d.header.commission_pct, sign: "add" as const }] : live.extras,
  };
}

export const summaryOf = (d: CostingDraft): CostingSummary => costingSummary(costingInputOf(d));

// ---------------------------------------------------------------------------
// The save rules — one list, read by the screen (stars, holds, "N to fix",
// Save) and by the server action.
// ---------------------------------------------------------------------------
export type CostingSection = "info" | "fabrics" | "consumption" | "cmt" | "trims" | "quotation";

export type CostingProblem = {
  section: CostingSection;
  fieldId?: string;
  label: string;
  message: string;
};

/** DOM ids the problems point at, built the same way by the screen. */
export const costingFieldId = {
  sample: "sc-sample",
  style: "sc-style",
  date: "sc-date",
  currency: "sc-currency",
  rate: "sc-rate",
  margin: "sc-margin",
  fabric: (key: string) => `sc-fab-${key}`,
  fabricRate: (key: string) => `sc-fab-yarn-${key}`,
  /** Price / KG when Direct is on — the one editable box then. */
  fabricDirect: (key: string) => `sc-fab-direct-${key}`,
  yarnMix: (key: string) => `sc-fab-mix-${key}`,
  weightFabric: (key: string) => `sc-w-fab-${key}`,
  weightGrams: (key: string) => `sc-w-g-${key}`,
  trimRate: (key: string) => `sc-t-rate-${key}`,
  trimQty: (key: string) => `sc-t-qty-${key}`,
  trimPackPrice: (key: string) => `sc-t-price-${key}`,
  trimPackSize: (key: string) => `sc-t-pack-${key}`,
  extraName: (key: string) => `sc-x-name-${key}`,
  extraValue: (key: string) => `sc-x-val-${key}`,
};

/**
 * What stops a save. With `draft`, only what makes it a record at all (the
 * Sample No — `cost_sheets.opportunity_id` is NOT NULL).
 */
export function costingProblems(d: CostingDraft, opts: { draft?: boolean } = {}): CostingProblem[] {
  const out: CostingProblem[] = [];
  const h = d.header;
  if (!h.opportunity_id) {
    out.push({ section: "info", fieldId: costingFieldId.sample, label: "SMP Number", message: "Choose the SMP Number." });
  }
  if (opts.draft) return out;

  if (!h.style_id) {
    out.push({ section: "info", fieldId: costingFieldId.style, label: "Style", message: "Choose the style line being costed." });
  }
  if (!h.costing_date) {
    out.push({ section: "info", fieldId: costingFieldId.date, label: "Costing Date", message: "Enter the Costing Date." });
  }

  const live = liveRows(d);
  if (live.fabrics.length === 0) {
    out.push({ section: "fabrics", label: "Fabric", message: "Add at least one fabric quality with its rate." });
  }
  for (const f of live.fabrics) {
    if (!f.fabric_id && !filled(f.quality)) {
      out.push({ section: "fabrics", fieldId: costingFieldId.fabric(f.key), label: "Fabric Quality", message: "Name the fabric quality." });
    }
    if (!f.is_direct && hasYarnMix(f) && Math.abs(yarnMixTotal(f) - 100) > 0.001) {
      out.push({
        section: "fabrics",
        fieldId: costingFieldId.yarnMix(f.key),
        label: "Yarn Mix",
        message: `The yarn mix adds to ${yarnMixTotal(f)}% — make it 100%.`,
      });
    }
    if (fabricPricePerKg(f) == null) {
      out.push({
        section: "fabrics",
        fieldId: f.is_direct ? costingFieldId.fabricDirect(f.key) : costingFieldId.fabricRate(f.key),
        label: "Rate",
        message: f.is_direct
          ? "Enter the direct Price / KG, or switch Direct off and derive it."
          : "Enter the yarn, knitting or dyeing rate so the fabric has a price per KG.",
      });
    }
  }

  if (live.weights.length === 0) {
    out.push({ section: "consumption", label: "Consumption", message: "Add at least one component weight: choose a size, then type the grams." });
  }
  for (const w of live.weights) {
    // A matrix line writes one row per size (`line|size`); its
    // problems belong to the LINE's own controls, reported once.
    if (w.key.includes("|")) continue;
    if (!w.fabric_key || !live.fabrics.some((f) => f.key === w.fabric_key)) {
      out.push({ section: "consumption", fieldId: costingFieldId.weightFabric(w.key), label: "Fabric", message: "Pick the fabric this component is cut from." });
    }
    if (gramsOf(w) == null) {
      out.push({ section: "consumption", fieldId: costingFieldId.weightGrams(w.key), label: "Weight", message: "Enter the weight in grams, or Length, Width and GSM." });
    }
  }

  for (const t of live.trims) {
    if (!t.item_id && !filled(t.description)) {
      out.push({
        section: "trims",
        // A hidden control cannot be revealed, so the error sits on one the row renders.
        fieldId: t.is_direct ? costingFieldId.trimRate(t.key) : costingFieldId.trimPackPrice(t.key),
        label: "Trim",
        message: "Name the trim, or remove the line.",
      });
    }
    // Package-priced lines: a pack size of 0 is never divided, and a price needs its consumption.
    const { problem } = trimCostPerPiece(t);
    if (problem === "pack_size") {
      out.push({ section: "trims", fieldId: costingFieldId.trimPackSize(t.key), label: "Pack size", message: "Pack size must be more than 0. Leave it blank if the price is for one unit." });
    } else if (problem === "consumption") {
      out.push({ section: "trims", fieldId: costingFieldId.trimQty(t.key), label: "Consumption", message: "Type how much one garment uses." });
    }
  }

  // A negative rate, weight or % is never a cost (UI/UX spec §5.2 "negative weights").
  const negative = (v: string) => (num(v) ?? 0) < 0;
  for (const f of live.fabrics) {
    if ([f.yarn_rate, f.knitting_rate, f.dyeing_rate, f.finishing_rate, f.process_loss_pct, f.direct_rate].some(negative)) {
      out.push({ section: "fabrics", fieldId: costingFieldId.fabric(f.key), label: "Rate", message: "A fabric rate cannot be negative." });
    }
  }
  for (const w of live.weights) {
    if ([w.weight_g, w.length_cm, w.width_cm, w.gsm, w.wastage_pct].some(negative)) {
      out.push({ section: "consumption", fieldId: costingFieldId.weightGrams(w.key), label: "Weight", message: "A weight or allowance cannot be negative." });
    }
  }
  if ([h.margin_pct, h.garment_waste_pct, h.overhead_pct, h.discount_pct, h.freight_per_pc, h.insurance_per_pc, h.buyer_target_price, h.commission_pct].some(negative)) {
    out.push({ section: "quotation", label: "Terms", message: "Margin, wastage, overhead, discount, freight and insurance cannot be negative." });
  }

  for (const e of live.extras) {
    if (!filled(e.name)) {
      out.push({ section: "quotation", fieldId: costingFieldId.extraName(e.key), label: "Charge", message: "Name the charge, or remove the line." });
    } else if (!filled(e.value)) {
      out.push({ section: "quotation", fieldId: costingFieldId.extraValue(e.key), label: "Charge", message: `Enter the value of ${e.name.trim()}, or remove the line.` });
    }
    if ((num(e.value) ?? 0) < 0) {
      out.push({ section: "quotation", fieldId: costingFieldId.extraValue(e.key), label: "Charge", message: "A charge cannot be negative — use Deduct on a price line." });
    }
  }

  if (!h.currency_code) {
    // No fieldId: CurrencyPicker takes no `id`, so the reveal falls back to the
    // section's first blank marker — which is this picker.
    out.push({ section: "quotation", label: "Currency", message: "Choose the buyer's currency." });
  }
  const rate = num(h.exchange_rate);
  if (rate == null || rate <= 0) {
    out.push({ section: "quotation", fieldId: costingFieldId.rate, label: "Exchange Rate", message: "Enter the exchange rate (INR per unit of currency)." });
  }
  if (!filled(h.margin_pct)) {
    out.push({ section: "quotation", fieldId: costingFieldId.margin, label: "Margin %", message: "Enter the target margin %." });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The wire
// ---------------------------------------------------------------------------
const s = z.string();
const sid = z.string().uuid().nullable();
const numStr = z.string().refine((v) => v.trim() === "" || Number.isFinite(Number(v)), "Enter a number.");

export const costingDraftSchema = z.object({
  header: z.object({
    opportunity_id: sid,
    style_id: sid,
    costing_date: s,
    currency_code: z.string().nullable(),
    exchange_rate: numStr,
    margin_pct: numStr,
    garment_waste_pct: numStr,
    overhead_pct: numStr,
    discount_pct: numStr,
    ship_mode: z.union([z.literal(""), z.literal("sea"), z.literal("air")]),
    costing_mode: z.enum(["direct", "calculated"]),
    freight_per_pc: numStr,
    insurance_per_pc: numStr,
    buyer_target_price: numStr,
    commission_pct: numStr,
    notes: s,
  }),
  pieces: z
    .array(
      z.object({
        key: s,
        piece_name: s,
        coordinate_id: sid,
        cmt: numStr,
        cmt_direct: z.boolean(),
        lines: z.array(
          z.object({
            key: s,
            kind: z.union([z.literal("cmt"), z.literal("embellishment")]),
            process_id: sid,
            process_name: s,
            rate: numStr,
          }),
        ),
        testing_cost: numStr,
        bank_cost: numStr,
        sample_cost: numStr.optional(),
      }),
    )
    .min(1, "A costing needs at least one garment piece."),
  fabrics: z.array(
    z.object({
      key: s,
      fabric_id: sid,
      quality: s,
      yarn_rate: numStr,
      yarns: z.array(z.object({ key: s, item_id: sid, yarn_name: s, mix_pct: numStr, rate: numStr })),
      knitting_rate: numStr,
      dyeing_rate: numStr,
      finishing_rate: numStr,
      process_loss_pct: numStr,
      is_direct: z.boolean(),
      direct_rate: numStr,
      processes: z.array(z.object({ key: s, process_id: sid, process_name: s, rate: numStr })),
    }),
  ),
  weights: z.array(
    z.object({
      key: s,
      piece_key: s,
      fabric_key: z.string().nullable(),
      component_ids: z.array(z.string().uuid()),
      size_name: z.string().nullable(),
      weight_g: numStr,
      length_cm: numStr,
      width_cm: numStr,
      gsm: numStr,
      wastage_pct: numStr,
    }),
  ),
  trims: z.array(z.object({ key: s, piece_key: s, item_id: sid, description: s, qty: numStr, rate: numStr, is_direct: z.boolean(), pack_price: numStr, pack_size: numStr })),
  quotes: z.record(z.string(), numStr),
  extras: z.array(
    z.object({
      key: s,
      section: z.union([z.literal("overhead"), z.literal("price")]),
      name: s,
      kind: z.union([z.literal("flat"), z.literal("pct")]),
      value: numStr,
      sign: z.union([z.literal("add"), z.literal("deduct")]),
    }),
  ),
}) satisfies z.ZodType<CostingDraft>;

/** Free text is stored in CAPITALS — through the Zod transform (AGENTS.md CAPITALS). */
const caps = (v: string) => capsTextNullable().parse(v) || null;

const n2 = (v: number | null) => (v == null ? null : String(Math.round(v * 10000) / 10000));

/**
 * The jsonb `save_sample_costing` takes (0688): rows with no blanks, children
 * pointing at their piece / fabric by POSITION, and the summary snapshot the
 * lists and quotes read. Built on the SERVER from the checked draft.
 */
export function toCostingPayload(d: CostingDraft, opts: { isDraft: boolean; parentId?: string | null }) {
  const live = liveRows(d);
  const summary = costingSummary(costingInputOf(d));
  const head = summary.groups[0]?.total;
  const pieceIndex = new Map(d.pieces.map((p, i) => [p.key, i]));
  const fabricIndex = new Map(live.fabrics.map((f, i) => [f.key, i]));
  const rate = num(d.header.exchange_rate);
  // ONE quote per piece, for every size (2026-10-17): sizes live in the Fabric tab only.
  const quotes = d.pieces.map((p, pi) => ({
    piece_index: pi,
    size_name: null,
    quoted_price: (d.quotes[quoteKey(p.key, null)] ?? "").trim(),
  }));

  return {
    header: {
      opportunity_id: d.header.opportunity_id,
      style_id: d.header.style_id,
      parent_id: opts.parentId ?? null,
      costing_date: d.header.costing_date,
      currency_code: d.header.currency_code,
      exchange_rate: d.header.exchange_rate.trim(),
      margin_pct: d.header.margin_pct.trim(),
      garment_waste_pct: d.header.garment_waste_pct.trim(),
      overhead_pct: d.header.overhead_pct.trim(),
      discount_pct: d.header.discount_pct.trim(),
      ship_mode: d.header.ship_mode,
      freight_per_pc: d.header.freight_per_pc.trim(),
      insurance_per_pc: d.header.insurance_per_pc.trim(),
      buyer_target_price: d.header.buyer_target_price.trim(),
      commission_pct: d.header.commission_pct.trim(),
      notes: caps(d.header.notes),
      is_draft: opts.isDraft,
      summary: head
        ? {
            fabric_cost: n2(head.fabric),
            cmt_cost: n2(head.cmt),
            garment_process_cost: n2(head.process),
            trims_cost: n2(head.trims),
            other_expenses_cost: n2(head.other),
            gross_cost: n2(head.gross),
            fob_inr: n2(head.quoted != null && rate ? head.quoted * rate : null),
            computed_fob: n2(head.calc),
            target_fob: n2(head.quoted),
            profit_loss_pct: n2(summary.lowestMarginPct),
          }
        : {},
    },
    pieces: d.pieces.map((p) => ({
      piece_name: caps(p.piece_name) ?? "GARMENT",
      coordinate_id: p.coordinate_id,
      cmt: p.cmt.trim(),
      cmt_direct: p.cmt_direct,
      // Blank lines are dropped here — the seeded blank row must never be saved.
      lines: p.lines
        .filter((l) => !isBlankPieceLine(l))
        .map((l) => ({ kind: l.kind, process_id: l.process_id, process_name: caps(l.process_name), rate: l.rate.trim() })),
      testing_cost: p.testing_cost.trim(),
      bank_cost: p.bank_cost.trim(),
      sample_cost: (p.sample_cost ?? "").trim(),
    })),
    fabrics: live.fabrics.map((f) => ({
      fabric_id: f.fabric_id,
      quality: caps(f.quality),
      // A mix makes the typed yarn rate moot; the derived one is stored, so a
      // reader that never opens the mix still sees the rate that was used.
      yarn_rate: hasYarnMix(f) ? String(f.yarns.reduce((t, y) => t + ((num(y.mix_pct) ?? 0) * (num(y.rate) ?? 0)) / 100, 0)) : f.yarn_rate.trim(),
      yarns: f.yarns.map((y) => ({ item_id: y.item_id, yarn_name: caps(y.yarn_name), mix_pct: y.mix_pct.trim(), rate: y.rate.trim() })),
      knitting_rate: f.knitting_rate.trim(),
      dyeing_rate: f.dyeing_rate.trim(),
      finishing_rate: f.finishing_rate.trim(),
      process_loss_pct: f.process_loss_pct.trim(),
      is_direct: f.is_direct,
      direct_rate: f.is_direct ? f.direct_rate.trim() : "",
      processes: f.processes.map((p) => ({ process_id: p.process_id, process_name: caps(p.process_name), rate: p.rate.trim() })),
    })),
    consumptions: live.weights
      .filter((w) => pieceIndex.has(w.piece_key))
      .map((w) => ({
        piece_index: pieceIndex.get(w.piece_key),
        fabric_index: w.fabric_key != null && fabricIndex.has(w.fabric_key) ? fabricIndex.get(w.fabric_key) : null,
        component_id: w.component_ids[0] ?? null,
        component_ids: w.component_ids,
        size_name: w.size_name,
        weight_g: w.weight_g.trim(),
        length_cm: w.length_cm.trim(),
        width_cm: w.width_cm.trim(),
        gsm: w.gsm.trim(),
        wastage_pct: w.wastage_pct.trim(),
      })),
    trims: live.trims
      .filter((t) => pieceIndex.has(t.piece_key))
      .map((t) => ({
        piece_index: pieceIndex.get(t.piece_key),
        item_id: t.item_id,
        description: caps(t.description),
        qty: t.qty.trim(),
        rate: t.rate.trim(),
        is_direct: t.is_direct,
        pack_price: t.pack_price.trim(),
        pack_size: t.pack_size.trim(),
      })),
    quotes: quotes.filter((q) => q.quoted_price !== ""),
    extras: live.extras.map((e) => ({
      section: e.section,
      name: caps(e.name) ?? "",
      kind: e.kind,
      value: e.value.trim(),
      sign: e.section === "price" ? e.sign : "add",
    })),
  };
}

/** The rate-memory key of a fabric line (UX plan P2.3): the master fabric, else its typed quality. */
export const rateMemoryKey = (fabricId: string | null, quality: string) =>
  fabricId ? `id:${fabricId}` : quality.trim() ? `q:${quality.trim().toUpperCase()}` : "";

/** The margin floor in words, for the band. Since 0725 the BUYER decides a
 *  costing (no MD step, see `submitSampleCosting`); the floor only warns. */
export const floorSentence = (lowest: number | null) =>
  lowest == null
    ? null
    : lowest < MARGIN_FLOOR_PCT
      ? `Lowest margin ${lowest.toFixed(1)}% is under the ${MARGIN_FLOOR_PCT}% floor — flagged red on the sheet.`
      : `Lowest margin ${lowest.toFixed(1)}% — clears the ${MARGIN_FLOOR_PCT}% floor.`;

/** The tail of the "sent to the MD" toast: the margin, flagged when under the floor. */
export const sentMarginNote = (lowest: number | null) =>
  lowest == null
    ? ""
    : ` — lowest margin ${lowest.toFixed(1)}%${lowest < MARGIN_FLOOR_PCT ? `, under the ${MARGIN_FLOOR_PCT}% floor` : ""}`;
