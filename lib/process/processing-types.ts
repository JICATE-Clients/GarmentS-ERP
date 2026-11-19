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
};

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

export type ProcessingLineInput = {
  re_id: string;
  item_id: string;
  description: string;
  program_kg: number | null;
  dispatch_kg: number;
  rate: number;
  color_name: string | null;
  shade_group: ShadeGroup | null;
  /** The line's Shade No (`dye_shades`, 0874) — a dyeing line names one; its group prices the line. */
  shade_id: string | null;
  target_gsm: number | null;
  target_dia: string | null;
};

export type ProcessingDeliveryInput = {
  /** Set when a saved DRAFT is being changed (0869) — rewritten in place, never a second delivery. */
  draft_id?: string | null;
  vendor_id: string;
  process_id: string;
  /** The process's sub-process — null = the plain process (0874, user D2: optional). */
  sub_category_id: string | null;
  chain_type: "single" | "multiple";
  /** Multiple Process: the steps in order (step 1 is normally the primary process). */
  chain: { process_id: string; sub_category_id: string | null; loss_pct: number }[];
  dc_date: string;
  expected_return_date: string | null;
  vehicle_no: string | null;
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
  chain: { process_id: string; sub_category_id: string | null; loss_pct: number }[];
  dc_date: string | null;
  expected_return_date: string | null;
  gst_rate_pct: number | null;
  allowed_loss_pct: number | null;
  notes: string | null;
  re_ids: string[];
  lines: { re_id: string; item_id: string; dispatch_kg: number; rate: number; color_name: string | null; shade_group: string | null; shade_id: string | null; target_gsm: number | null; target_dia: string | null }[];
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
