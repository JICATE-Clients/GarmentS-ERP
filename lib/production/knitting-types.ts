import type { KnitGrnFabricInput } from "./knitting-qc-types";

/**
 * KNITTING HUB — shared types and the one formula (doc/process/knitting-plan.md, DB 0825).
 *
 * A Knitting Order IS a Process Order of type knitting (plan §1): its fabrics and their yarn
 * explosion live in `process_order_knit_fabrics` / `process_order_knit_yarns`, and every yarn
 * row is also a `process_order_lines` row, so Stores ▸ Process DC sends the yarn against it
 * with no knitting-specific code.
 *
 * THE FORMULA IS WRITTEN TWICE, ON PURPOSE, AND MUST AGREE: `yarnRequirement` below is the
 * screen's live preview; `knitting_order_save` (0825) computes the stored figure from the
 * same inputs and never takes the browser's number. Change one, change both.
 */

export type KnitWidthForm = "open_width" | "tubular";

export const WIDTH_FORM_LABELS: Record<KnitWidthForm, string> = {
  open_width: "Open Width",
  tubular: "Tubular",
};

export const PLY_OPTIONS = ["Single", "2-Ply", "3-Ply"] as const;

/**
 * Round to 3 decimals the way Postgres `round(x, 3)` does — half away from zero, on the
 * DECIMAL value. A plain `Math.round(n * 1000)` sees 115.11 × 0.95 = 109.3545 as
 * 109354.4999… in binary and gave 109.354 on screen while the saved line said 109.355
 * (KO/26-27/0001, 2026-11-11). `toPrecision(12)` drops the binary noise first.
 */
const r3 = (n: number) => Math.round(Number((n * 1000).toPrecision(12))) / 1000;

/**
 * Yarn needed for one yarn of one fabric:
 *   required = fabric kg × blend% × (1 + allowance%)
 *   bags     = ceil(required ÷ bag weight)                (when a bag weight is given)
 *   cap      = bags × bag weight, else required            — the most one Process DC line may
 *                                                          send (+1 bag rule, user D2)
 */
export function yarnRequirement(
  programmedKg: number,
  blendPct: number,
  allowancePct: number,
  bagWeightKg: number | null,
): { required: number; bags: number | null; cap: number } {
  const required = r3(programmedKg * (blendPct / 100) * (1 + allowancePct / 100));
  if (bagWeightKg && bagWeightKg > 0) {
    const bags = Math.ceil(required / bagWeightKg - 1e-9);
    return { required, bags, cap: r3(bags * bagWeightKg) };
  }
  return { required, bags: null, cap: required };
}

/** Expected rolls = ceil(programmed ÷ roll weight). */
export function expectedRolls(programmedKg: number, rollWeightKg: number | null): number | null {
  if (!rollWeightKg || rollWeightKg <= 0 || !(programmedKg > 0)) return null;
  return Math.ceil(programmedKg / rollWeightKg - 1e-9);
}

/** The Fabric BOM slice a knitting line is programmed from: one fabric at one dia, one form. */
export const knitSourceKey = (fabricId: string, dia: string | null, widthForm: string | null) =>
  `${fabricId}|${(dia ?? "").trim().toUpperCase()}|${widthForm ?? ""}`;

/** One fabric the order's current Fabric BOM needs knitted — a pick for Tab 1. */
export type KnitCandidate = {
  key: string;
  /** The RE this slice is on (0836: one Knitting Order may hold fabrics of several REs). */
  sales_order_id: string;
  re_no: string | null;
  fabric_item_id: string;
  fabric_name: string;
  /** The Fabric BOM's dia is the FINISHED width the garment needs (client 2026-11-11) —
   *  the knitting dia that gives it is typed on the KO. */
  finish_dia: string | null;
  width_form: KnitWidthForm | null;
  gsm: number | null;
  /** The BOM's requirement for this slice (kg, after its own wastage). */
  bom_kg: number;
  /** Already on other (non-cancelled) knitting orders of this RE, kg. */
  programmed_elsewhere_kg: number;
  /** The PLACED knitting order (not draft / cancelled) of this RE that already holds this slice —
   *  the picker greys it "(Program Placed — KO/..)" (0835). Null = free. */
  placed_on: string | null;
  /** PARTIAL ALLOCATION (0847, user 2026-11-14): kg of this slice on PLACED Knitting Orders of this
   *  RE (not draft, not cancelled, not this order). Balance = bom_kg − placed_kg. */
  placed_kg: number;
  /** The balance was closed by hand — the slice reads Fully Placed (0847). */
  short_closed: { kg: number; reason: string } | null;
  /** The fabric item's Category — the header's Category pill narrows the picker to it (0845). */
  category_id: string | null;
  /** 0845 — this RE's approved budget Knitting rate for the fabric; null = none. */
  budget_rate: number | null;
  /** The fabric master's blend (`material_mixings`). Empty = no composition. */
  yarns: { yarn_item_id: string; yarn_name: string; blend_pct: number | null }[];
};

export type KnitCandidatesResult =
  | { ok: true; customer: string | null; bom_code: string | null; candidates: KnitCandidate[]; note: string | null }
  | { ok: false; error: string };

export type KnitYarn = {
  id: string;
  yarn_item_id: string;
  yarn_name: string;
  blend_pct: number;
  allowance_pct: number;
  required_kg: number;
  bag_weight_kg: number | null;
  required_bags: number | null;
  /** DC CAP typed by the store (0837); null = the calculated cap (whole bags). */
  dc_cap_override_kg: number | null;
  /** The Process Order line behind the yarn — what a Yarn DC line points at (0825). */
  process_order_line_id: string | null;
  /** BY VENDOR (0857): the knitter supplies this yarn from their own stock — no DC, nothing drawn on receipt. */
  by_vendor: boolean;
  /** What has gone out on Process DCs against this yarn (kg). */
  dispatched_kg: number;
  /** Phase 3 (0830): knitted into fabric · back on the shelf · written off at close. */
  used_kg: number;
  returned_kg: number;
  written_off_kg: number;
  /** 0833: moved, still at the knitter, onto another Knitting Order (no DC, no transport). */
  transferred_kg: number;
  /** Still at the knitter = dispatched − used − returned − written off − moved to another order. */
  at_knitter_kg: number;
};

export type KnitFabric = {
  id: string;
  sno: number;
  /** The RE this fabric is knitted for (0836) — its stock belongs to that RE. */
  sales_order_id: string | null;
  re_no: string | null;
  fabric_item_id: string;
  fabric_name: string;
  /** The fabric item's Category (0846 — the Fabric GRN filters by it). */
  category_id: string | null;
  category_name: string | null;
  /** The fabric master's structure code (`circular` / `flat_knit` / `woven`, config_lookups
      kind `fabric_structure`). A flat knit has no diameter: the Fabric GRN asks it Rolls and Weight only. */
  fabric_structure?: string | null;
  /** 0923 — FLAT KNIT ONLY: the sizes this trim is made in, from the RE's current Fabric BOM, with
   *  the garment pieces planned per size (the receipt's size rows open from these). Empty when the
   *  fabric is circular, or the BOM has no size rows for it. */
  flat_sizes?: { size_id: string; size_name: string; planned_pcs: number }[];
  source_key: string | null;
  width_form: KnitWidthForm | null;
  knit_dia: string | null;
  finished_dia: string | null;
  /** FINISHING GSM — the BOM's (0835 relabel; the column stays `gsm`). */
  gsm: number | null;
  /** KNITTING GSM (0835) — what the knitter knits to; defaults to the finishing GSM. */
  knit_gsm: number | null;
  loop_length: number | null;
  loop_length_ref: number | null;
  gauge_id: string | null;
  /** The gauge's name ("24 GG") — read-only display, e.g. the Fabric GRN's line (2026-11-19). */
  gauge_name?: string | null;
  ply: string | null;
  programmed_kg: number;
  roll_weight_kg: number | null;
  expected_rolls: number | null;
  rate_per_kg: number;
  /** 0845 — the RE's approved budget Knitting rate for this fabric; null = none to compare. */
  budget_rate: number | null;
  yarns: KnitYarn[];
  /** Fabric received back so far (0830). */
  received_kg: number;
  received_rolls: number;
};

/** One fabric receipt (0830) — what the knitter delivered, on one of their DCs. */
export type KnitReceipt = {
  id: string;
  /** 0831: a Fabric Receipt (PRC-n) or a Yarn Return (KYR-n) — never both on one document. */
  kind: "fabric" | "yarn_return";
  code: string | null;
  receipt_date: string;
  vendor_dc_no: string | null;
  rolls: number;
  fabric_kg: number;
  returned_kg: number;
  bill: number | null;
};

/** The live reconciliation (spec §2.5): every figure is a sum of posted documents. */
export type KnitAnalysis = {
  programmed_kg: number;
  fabric_received_kg: number;
  yarn_sent_kg: number;
  yarn_used_kg: number;
  yarn_returned_kg: number;
  written_off_kg: number;
  /** Still at the knitter — "yarn to be returned / process loss". */
  balance_kg: number;
  /** balance ÷ sent × 100 (null before any yarn has gone out). */
  loss_pct: number | null;
  allowed_loss_pct: number | null;
  over_limit: boolean;
};

/** Spec §3.3, from the order's own rows. */
export function knitAnalysis(fabrics: readonly KnitFabric[], allowed: number | null): KnitAnalysis {
  let programmed = 0, received = 0, sent = 0, used = 0, returned = 0, off = 0, bal = 0;
  for (const f of fabrics) {
    programmed += f.programmed_kg;
    received += f.received_kg;
    for (const y of f.yarns) {
      // Yarn moved on to another order (0833) was never this order's to lose.
      sent += y.dispatched_kg - y.transferred_kg;
      used += y.used_kg;
      returned += y.returned_kg;
      off += y.written_off_kg;
      bal += y.at_knitter_kg;
    }
  }
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const loss = sent > 0 ? Math.round((bal / sent) * 100 * 1000) / 1000 : null;
  return {
    programmed_kg: r(programmed),
    fabric_received_kg: r(received),
    yarn_sent_kg: r(sent),
    yarn_used_kg: r(used),
    yarn_returned_kg: r(returned),
    written_off_kg: r(off),
    balance_kg: r(bal),
    loss_pct: loss,
    allowed_loss_pct: allowed,
    over_limit: loss != null && (allowed == null ? bal > 0.0005 : loss > allowed + 0.0005),
  };
}

export type KnittingOrderStatus =
  | "draft" | "issued" | "in_process" | "partially_received" | "received" | "closed" | "cancelled";

/** The knitting words for the process order statuses (spec: Draft → Yarn Issued → In Knitting → Completed). */
export const KNIT_STATUS_LABELS: Record<KnittingOrderStatus, string> = {
  draft: "Draft",
  issued: "Issued",
  in_process: "In Knitting",
  partially_received: "Partly Received",
  received: "Received",
  closed: "Completed",
  cancelled: "Cancelled",
};

/** A Yarn DC (Process DC, 0786) raised against the knitting order. */
export type KnitDc = {
  id: string;
  code: string | null;
  dc_date: string | null;
  status: string;
  kg: number;
  bags: number | null;
  /** 0833: a PAPER DC — yarn already at the knitter, moved here from this Knitting Order. */
  moved_from: string | null;
};

/** Yarn of this knitter, at the knitter on ANOTHER open Knitting Order (0833) — can be moved here. */
export type KnitYarnAtKnitter = {
  from_yarn_id: string;
  from_order_code: string | null;
  from_re_no: string | null;
  yarn_item_id: string;
  yarn_name: string;
  fabric: string;
  at_knitter_kg: number;
};

export type KnittingOrder = {
  id: string;
  code: string | null;
  status: KnittingOrderStatus;
  vendor_id: string;
  vendor_name: string | null;
  /** The FIRST RE of the order (0836 keeps the header column for lists and filters). */
  sales_order_id: string | null;
  /** Every RE on the order, joined — "HO/RE/26-27/0017, HO/RE/26-27/0013". */
  order_number: string | null;
  /** The REs on the order, in the order their fabrics were added (0836). */
  res: { id: string; order_number: string | null }[];
  order_date: string | null;
  expected_date: string | null;
  allowed_loss_pct: number | null;
  notes: string | null;
  total_amount: number;
  created_at: string;
  created_by: string | null;
  fabrics: KnitFabric[];
  dcs: KnitDc[];
  receipts: KnitReceipt[];
  /** 0830 — a close past the Allowed Loss % waits for the MD. */
  close_pending: boolean;
  close_reason: string | null;
  close_remark: string | null;
  /**
   * 0917 — the CLOSE GATE's inputs (client 2026-11-20): `max_allowed_loss_pct` is the Admin rule
   * (Master Rules), `limit_pct` the limit THIS order closes at (`knitCloseLimit`: the rule, or the
   * order's tighter Allowed Loss %), `is_admin` whether the viewer may close past it
   * (`system_admin:edit`). Feed `closeGate` (lib/production/knit-close-gate.ts).
   */
  close_rule: { max_allowed_loss_pct: number; limit_pct: number; is_admin: boolean };
  /** 0844 — why the order was cancelled. */
  cancel_reason: string | null;
  /** 0845 — GST % on the knitting charge; Net Rate is before GST. */
  gst_rate_pct: number | null;
  /** 0845 — By Vendor: the knitter uses their own yarn (no yarn lines, no DC). */
  is_by_vendor: boolean;
  /** 0845 — the MD's word on a Net Rate above (or without) budget. Null = not asked. */
  rate_approval: "pending" | "approved" | "rejected" | null;
  rate_approval_note: string | null;
};

export type KnittingOrderListRow = {
  id: string;
  code: string | null;
  status: KnittingOrderStatus;
  vendor_name: string | null;
  order_number: string | null;
  order_date: string | null;
  expected_date: string | null;
  programmed_kg: number;
  fabric_count: number;
  /** Fabric categories on the order (one KO may knit several fabrics) — the Category filter. */
  categories: { id: string; name: string }[];
  vendor_id: string | null;
  /** Yarn the program needs: sum of the yarn rows' required kg (blend x allowance, before the bag round-up). */
  yarn_program_kg: number;
  /** Yarn that has left on a sent Job Work DC (draft and cancelled DCs move nothing). */
  yarn_issued_kg: number;
  /** max(program - issued, 0) per yarn row, summed — an over-sent row never hides another's shortfall. */
  yarn_pending_kg: number;
  /**
   * Can this unit's bins cover what is still to issue, yarn by yarn, today?
   * null when nothing is pending, or the order is finished / cancelled — a badge there would
   * answer a question nobody is asking.
   */
  stock_status: "available" | "deficit" | null;
  /** The yarns short, for the badge's tooltip: "COTTON 30S — short 120 kg". */
  stock_short: string[];
  /** Kg this unit's bins hold of the yarns still to issue (each pending yarn counted once). */
  yarn_stock_kg: number;
  /** FILTER FACETS (2026-11-14, the Orders drawer): every RE on the order, its buyers, By Vendor. */
  re_numbers: string[];
  buyer_names: string[];
  /** One per RE on the order: its buyer (the garment order's customer) and the fabric categories
   *  of its lines — the "RE No · Buyer · Fabric Category" label (client 2026-11-19). */
  re_details: { re_no: string; buyer: string | null; categories: string[] }[];
  is_by_vendor: boolean;
  /**
   * FABRIC GRN FACETS (client 2026-11-19). What the order is knitted FOR, read off its links:
   * an RE (header or any fabric line's sales_order_id) is "re"; process_orders.iwo_id is "iwo",
   * or "sample" when that IWO is a sample one (internal_work_orders.is_sample — the SIW series
   * raised from Sample grouping). An order may carry more than one; none means plain stock knitting.
   */
  order_types: KnitOrderType[];
  /** Bulk = knitted for an RE, Sample = for a sample IWO, General = anything else. */
  group_type: KnitGroupType;
  /** The IWO / SIW number, when the order is knitted for one. */
  iwo_code: string | null;
  created_at: string;
  created_by: string | null;
};

export type KnitOrderType = "re" | "iwo" | "sample";
export const KNIT_ORDER_TYPE_LABELS: Record<KnitOrderType, string> = { re: "RE", iwo: "IWO", sample: "Sample (SIW)" };
export type KnitGroupType = "bulk" | "sample" | "general";
export const KNIT_GROUP_TYPE_LABELS: Record<KnitGroupType, string> = { bulk: "Bulk", sample: "Sample", general: "General" };

export type KnitOption = { id: string; name: string; inactive?: boolean };

/** What the editor sends; the server recomputes every derived figure. */
export type KnittingOrderInput = {
  vendor_id: string;
  sales_order_id: string | null;
  order_date: string | null;
  expected_date: string | null;
  allowed_loss_pct: number | null;
  notes: string | null;
  /** 0845 — GST % on the knitting charge. */
  gst_rate_pct: number | null;
  /** 0845's header switch, retired by 0857 (By Vendor is per yarn now). Never sent by the screen;
   *  the server derives `process_orders.is_by_vendor` from the yarn lines. */
  is_by_vendor?: boolean;
  fabrics: {
    /** 0849: the saved line's id — an order past draft is updated IN PLACE (DCs and receipts point at it). */
    id?: string | null;
    /** The fabric's own RE (0836); blank = the header's. */
    sales_order_id: string | null;
    fabric_item_id: string;
    source_key: string | null;
    width_form: KnitWidthForm | null;
    knit_dia: string | null;
    finished_dia: string | null;
    gsm: number | null;
    /** Blank = the finishing GSM (knitting_order_save, 0835). */
    knit_gsm: number | null;
    loop_length: number | null;
    /* loop_length_ref is no longer sent (client 2026-11-12, "Loop Ref" removed); the column stays. */
    gauge_id: string | null;
    ply: string | null;
    programmed_kg: number;
    roll_weight_kg: number | null;
    rate_per_kg: number;
    /** `dc_cap_kg`: the store's DC Cap (0837); null = calculated. */
    yarns: { id?: string | null; yarn_item_id: string; blend_pct: number; allowance_pct: number; bag_weight_kg: number | null; dc_cap_kg: number | null; by_vendor: boolean }[];
  }[];
};

/** What the receipt form sends (0830); the server derives every yarn figure. */
export type KnitReceiptInput = {
  /** `transporter` (0837). A FABRIC receipt needs vendor_dc_no + vendor_dc_date (0837). */
  header: { receipt_date: string; vendor_dc_no: string | null; vendor_dc_date: string | null; vehicle_no: string | null; transporter?: string | null; notes: string | null };
  fabrics: { knit_fabric_id: string; rolls: number | null; net_kg: number; gross_kg: number | null; received_dia: string | null; store_id: string; bin_id: string | null; lot_no: string | null }[];
  returns: { knit_yarn_id: string; kg: number; bags: number | null; store_id: string; bin_id: string | null }[];
  /** PARTY STOCK (0837): yarn this knitter sends straight to another knitter's Knitting Order. */
  party?: { knit_yarn_id: string; to_order_id: string; kg: number }[];
};

/**
 * MULTI-ORDER FABRIC GRN (0846): one knitter's DC, fabric for several Knitting Orders. Each
 * order's lines post as its own receipt under the GRN; `close` closes every order on it.
 */
export type KnitGrnInput = {
  header: { receipt_date: string; vendor_id: string; vendor_dc_no: string; vendor_dc_date: string; vehicle_no: string | null; category_id: string | null; notes: string | null };
  /** Each fabric in 0882's shape — QC status, Rejection / Replacement, bin split (knitting-qc-types.ts). */
  orders: { order_id: string; fabrics: KnitGrnFabricInput[] }[];
  close: boolean;
  reason: string;
};

/** An open Knitting Order of ANOTHER knitter that Party Stock yarn may go to (0837). */
export type KnitPartyTarget = {
  id: string;
  code: string | null;
  vendor_name: string | null;
  /** The yarn items it carries — Party Stock must be a yarn the target uses. */
  yarn_item_ids: string[];
};

/** One yarn row's Send Qty on the program (user 2026-11-12) — by position, see dispatchKnittingYarn. */
export type KnitSendLine = {
  fabric_index: number;
  yarn_index: number;
  store_id: string;
  bin_id: string | null;
  kg: number;
  bags: number | null;
  bag_weight_kg: number | null;
};
