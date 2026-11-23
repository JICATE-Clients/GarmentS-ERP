/**
 * PROCESS ▸ PROCESSING — Processing Delivery (DC), Fabric Receipt (GRN), Processing Analysis.
 * Spec "Dyeing & Processing Delivery Module" (user 2026-11-17); plan doc/process/processing-delivery-plan.md.
 * DB: 0864 (fabric stage on stock, order process + chain), 0865 (line RE, program / target), 0859–0863
 * (rates, budget, MD approval). A Processing Delivery IS a `process_orders` row + its Process DC.
 */
import type { ShadeGroup } from "@/lib/process/rate-confirmation-types";

export type ProcessKind = "dyeing" | "printing" | "washing" | "finishing";

/** A fabric process the module can deliver for, and the stages it takes and gives (0563 / 0864). */
export type ProcessingProcess = {
  id: string;
  name: string;
  kind: ProcessKind;
  /** Stage ids this process may run on — the "Process Only Show" filter (spec §3). */
  input_stage_ids: string[];
  /** Stage id it PRODUCES (its base stage) — null keeps the input's (compacting, stentering …). */
  output_stage_id: string | null;
  inactive: boolean;
  /** Its sub-processes (`process_sub_categories`, 0227) — DYEING ▸ WITH BIOWASH. Empty = none (0874). */
  sub_categories: { id: string; name: string }[];
};

export type StageLabel = { id: string; label: string };

/** One fabric of an RE that its current Fabric BOM routes through the chosen process (spec §7.2). */
export type ProcessingCandidate = {
  key: string;
  re_id: string;
  re_no: string | null;
  item_id: string;
  fabric_name: string;
  category_name: string | null;
  /** The plan's colour for this line (combo / fabric colour) — dyeing's Target Colour. */
  colour: string | null;
  dia: string | null;
  /** Program Weight — the plan's weight for this process (Fabric BOM requirement, kg). */
  program_kg: number;
  /** Already on another (not cancelled) processing delivery for this process. */
  placed_kg: number;
  /** The fabric's Fabric BOM route, in order (Process is a column of the lines, user 2026-11-20) —
   *  what a line's Process cell is pre-filled from. */
  bom_route?: { process_id: string; sub_category_id: string | null; /** The BOM's own name for the step — shown when the
   *  process is not in the delivery's Process list (not `for_fabric`), so the cell never prints a raw id. */ name?: string }[];
  /** FLAT KNIT (collars, cuffs — item fabric structure `flat_knit`): sent in PIECES and kg, size by size
   *  (redesign phase 3, 0926). The sizes and planned pieces are the RE's current Fabric BOM's. */
  is_flat_knit?: boolean;
  flat_sizes?: FlatSize[];
};

/** One garment size a flat-knit trim is made in, with the BOM's planned pieces (0926). */
export type FlatSize = { size_id: string; size_name: string; planned_pcs: number };
/** A flat-knit line's size row as sent (0926): pieces and kg; Σ kg = the line's dispatch kg. */
export type LineSize = { size_id: string; pieces: number; net_kg: number };

/** RE-owned fabric stock at an allowed stage, lot by lot (0864 `fabric_stage_balances`). */
export type ProcessingStock = {
  re_id: string;
  item_id: string;
  store_id: string;
  store_name: string;
  bin_id: string | null;
  bin_code: string | null;
  lot_no: string | null;
  stage_id: string | null;
  qty: number;
  first_in: string | null;
  /** 0890: a knitted fabric's dia — the DC line sends it, so the dia's balance nets out. Null = not dia-tracked. */
  finishing_dia: string | null;
  knitting_dia: string | null;
};

/** A chain step as the step card holds it (0925, U1). */
export type ChainCardStep = { process_id: string; sub_category_id: string | null; loss_pct: number; basic_rate?: number | null; rate_auto?: boolean };

export type ProcessingLineInput = {
  re_id: string;
  item_id: string;
  description: string;
  program_kg: number | null;
  dispatch_kg: number;
  rate: number;
  color_name: string | null;
  shade_group: ShadeGroup | null;
  /** The line's Shade No, typed and not a master (user 2026-11-20, 0924). The Shade Group prices the line. */
  shade_no: string | null;
  target_gsm: number | null;
  target_dia: string | null;
  /** Multiple Process: a Basic Rate per chain step (0921, D1). The line's `rate` = Σ basic_rate. */
  step_rates?: ChainStepRate[];
  /** Circular knit: rolls sent with the kg (0925). */
  rolls?: number | null;
  /** Flat knit (0926): pieces = Σ sizes' pieces; dispatch_kg = Σ sizes' kg. */
  pieces?: number | null;
  sizes?: LineSize[];
};

export type ProcessingDeliveryInput = {
  /** Set when a saved DRAFT is being changed (0869) — rewritten in place, never a second delivery. */
  draft_id?: string | null;
  vendor_id: string;
  process_id: string;
  /** The process's sub-process — null = the plain process (0874, user D2: optional). */
  sub_category_id: string | null;
  chain_type: "single" | "multiple";
  /** Multiple Process: the steps in order (step 1 is normally the primary process). `basic_rate` is the step
   *  card's delivery-level rate (0925, U1) — null = priced per line (dyeing) or none. */
  chain: ChainCardStep[];
  dc_date: string;
  expected_return_date: string | null;
  vehicle_no: string | null;
  /** Printed on the DC (redesign phase 1, transport panel). */
  transporter?: string | null;
  /** 0925 — LR / lorry receipt no and the driver's phone, printed on the DC. */
  lr_no?: string | null;
  driver_phone?: string | null;
  /** 0932 — why a rate is more than budget (or has none); asked before Delivery Now goes to the MD. */
  budget_reason?: string | null;
  gst_rate_pct: number;
  allowed_loss_pct: number | null;
  notes: string | null;
  lines: ProcessingLineInput[];
};

/** A saved draft, as the editor reopens it (0869). */
export type ProcessingDraft = {
  id: string;
  code: string | null;
  vendor_id: string | null;
  process_id: string;
  sub_category_id: string | null;
  chain_type: "single" | "multiple";
  chain: ChainCardStep[];
  dc_date: string | null;
  expected_return_date: string | null;
  gst_rate_pct: number | null;
  allowed_loss_pct: number | null;
  notes: string | null;
  re_ids: string[];
  lines: { re_id: string; item_id: string; dispatch_kg: number; rate: number; color_name: string | null; shade_group: string | null; shade_no: string | null; target_gsm: number | null; target_dia: string | null; step_rates?: ChainStepRate[]; rolls?: number | null; pieces?: number | null; sizes?: LineSize[] }[];
  /** Why it cannot be changed (not a draft, with the MD, a DC raised) — null = it can. */
  locked: string | null;
};

/** A processing delivery as the register lists it. */
export type ProcessingDeliveryRow = {
  id: string;
  code: string | null;
  status: string;
  rate_approval: string | null;
  process_name: string | null;
  chain: string[];
  vendor_name: string | null;
  re_nos: string[];
  sent_kg: number;
  received_kg: number;
  dc_codes: { id: string; code: string | null; status: string }[];
  /** A Processing GRN stands on this delivery — it cannot be deleted until that GRN is (0873, strict LIFO). */
  has_grn: boolean;
  created_at: string;
  created_by: string | null;
};

/** Processing Analysis — one row per delivery (spec §1, "Processing Analysis Ledger"). */
export type ProcessingAnalysisRow = {
  id: string;
  code: string | null;
  process_name: string | null;
  chain: string[];
  vendor_name: string | null;
  re_nos: string[];
  sent_kg: number;
  used_kg: number;
  received_kg: number;
  at_vendor_kg: number;
  loss_kg: number;
  loss_pct: number | null;
  /** Allowed loss — the order's %, or a chain's steps compounded: 1 − Π(1 − loss_i). */
  allowed_pct: number | null;
  over: boolean;
  billed: number;
  status: string;
};

/** Allowed loss of a chain: the steps compound — 3 % then 2 % is 4.94 %, not 5 %. */
export function compoundedLoss(steps: readonly number[]): number {
  const keep = steps.reduce((t, p) => t * (1 - (p || 0) / 100), 1);
  return Math.round((1 - keep) * 100 * 1000) / 1000;
}

/* ───────── Multi-stage processing (doc/process/processing-multi-stage-plan.md, 0921 / 0922) ───────── */

/** One chain step's Basic Rate on a DC line (`process_order_line_step_rates`, 0921). */
/** A line's step (0921 rate; 0927: the line's own route — its rows ARE the steps, with each step's loss %). */
export type ChainStepRate = { sno: number; process_id: string; sub_category_id: string | null; basic_rate: number; rate_auto: boolean; loss_pct?: number };

/** One step's weights on a chain GRN line (0922). Loss is computed, never stored. */
export type ReceiptStage = { sno: number; process_id: string; process_name: string; received_kg: number; delivered_kg: number; loss_pct_allowed: number };

export type ProcessingQcStatus = "passed" | "pending" | "failed";

/** One bin of a receipt line's split — net_kg across the bins sums to the line's received kg. */
export type ReceiptBin = { bin_id: string; rolls: number | null; net_kg: number };

/** One processing hop of a lot's route (`processing_route_hops`, 0922). */
export type RouteHop = { lot_no: string; hop: number; order_id: string; order_code: string | null; vendor_name: string | null; process_name: string; sent_kg: number; received_kg: number; loss_kg: number };

/** A chain step as the GRN shows it — its process and the loss it is allowed (`process_order_chain_steps`). */
export type ReceiptChainStep = { sno: number; process_id: string; process_name: string; loss_pct: number };

/** One DC line the processing GRN receives against (`getProcessingReceiptSheet`). */
export type ProcessingReceiptSheetLine = {
  dc_line_id: string;
  process_order_line_id: string | null;
  item_id: string;
  item_name: string;
  lot_no: string | null;
  sent_kg: number;
  /** Already accounted for on earlier receipts of this DC line. */
  used_so_far_kg: number;
  received_so_far_kg: number;
  /** Chain DCs: one row per step, weights 0 — the form fills them. Empty on a single-process DC. */
  stages: ReceiptStage[];
  /** 0930 FLAT KNIT: the item comes back in pieces AND kg, size by size. */
  is_flat_knit: boolean;
  /** The sizes the delivery SENT (0926), with their pieces — the rows the receipt opens with. Empty =
   *  the DC carried no sizes: one box of pieces for the whole line. */
  sent_sizes: { size_id: string | null; size_name: string; pieces: number }[];
};

/** Everything the processing GRN form needs beyond `getProcessDc` (0922). */
export type ProcessingReceiptSheet = {
  dc_id: string;
  dc_code: string | null;
  order_id: string;
  order_code: string | null;
  vendor_name: string | null;
  process_name: string | null;
  chain_type: "single" | "multiple";
  allowed_loss_pct: number | null;
  steps: ReceiptChainStep[];
  lines: ProcessingReceiptSheetLine[];
};

/** A stage row as the receipt RPC takes it (per line, chain DCs only). */
export type ReceiptStageInput = { sno: number; received_kg: number; delivered_kg: number };

/** A processing GRN line waiting on QC (0922, qc_status = 'pending') — the Pending QC queue. */
export type ProcessingPendingQcLine = {
  id: string;
  receipt_id: string;
  receipt_code: string | null;
  receipt_date: string | null;
  dc_code: string | null;
  order_id: string | null;
  order_code: string | null;
  re_no: string | null;
  vendor_name: string | null;
  process_name: string | null;
  item_name: string;
  lot_no: string | null;
  received_kg: number;
  used_kg: number;
  /** The store picked at receipt, if any — the pass falls back to it. */
  store_id: string | null;
  /** The GRN's — who received it and when (withCreators). */
  created_at: string;
  created_by: string | null;
};

