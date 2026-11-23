/**
 * Knitting ▸ Fabric Receipt — QC status and bin split (migration 0882).
 *
 * The wire shapes for `knitting_grn_post(p_header, p_orders, p_close, p_reason)`'s new
 * per-fabric fields and for `knitting_qc_decide(p_receipt_fabric_id, p_decision)`.
 * The database is the rule; this file only names what it accepts.
 *
 * QC, per fabric line:
 *  - passed  — today's behaviour: stock into the bin(s), yarn drawn from the knitter by
 *              blend %, the line's kg × rate on the knitter's draft bill.
 *  - pending — the kg is recorded, the yarn IS drawn from the knitter (the fabric left
 *              them), but NO stock, NO bin, NO bill. Decided later with knitting_qc_decide.
 *  - failed  — no usable stock and no bill; the kg sits in the unit's Rejection store and
 *              goes back on a Rejection or Replacement DC (`vendor_returns`, dc_kind).
 *              The yarn is NOT drawn (or is put back), so the knitting order's balance
 *              reopens by that much.
 *
 * "Received" for a knitting order = passed + pending kg. A failed line never counts —
 * filter `qc_status <> 'failed'` wherever net_kg is summed.
 */

export type KnitQcStatus = "passed" | "pending" | "failed";
export type KnitQcAction = "rejection" | "replacement";

/** One bin of a fabric line's split. Bin kg must sum to the line's net_kg (to 3 dp). */
export type KnitFabricBinInput = {
  bin_id: string;
  rolls?: number | null;
  net_kg: number;
};

/**
 * One element of `p_orders[i].fabrics` for knitting_grn_post. Fields up to `lot_no`
 * are unchanged from 0846; the rest are new and all optional (absent = passed, single bin).
 */
export type KnitGrnFabricInput = {
  knit_fabric_id: string;
  net_kg: number;
  rolls?: number | null;
  gross_kg?: number | null;
  received_dia?: string | null;
  /** Required when passed. Optional when pending (may be chosen at QC). Ignored when failed. */
  store_id?: string | null;
  /** Single-bin receipt (today's behaviour). Ignored when `bins` is non-empty. */
  bin_id?: string | null;
  lot_no?: string | null;
  /** Bin split — only honoured when passed; ignored for pending / failed. */
  bins?: KnitFabricBinInput[];
  /** Default "passed". */
  qc_status?: KnitQcStatus;
  /** Required iff qc_status = "failed". */
  qc_action?: KnitQcAction | null;
  /** Required iff qc_status = "failed". */
  qc_reason?: string | null;
  /** 0923 — FLAT KNIT: pieces received, size by size (Σ net_kg = the line's net_kg). A flat-knit line
   *  is refused without pieces; a circular line sends neither. */
  sizes?: KnitFabricSizeInput[];
  /** 0923 — the line's piece count when it has no size rows. */
  pieces?: number | null;
};

/** 0923 — one size row of a flat-knit receipt line. `size_id` null = a trim with no size. */
export type KnitFabricSizeInput = { size_id: string | null; pieces: number; net_kg: number };

export type KnitGrnOrderInput = {
  order_id: string;
  fabrics: KnitGrnFabricInput[];
};

/** `p_decision` for knitting_qc_decide. */
export type KnitQcDecision =
  | {
      status: "passed";
      /** Defaults to the store already on the line; one is required by then. */
      store_id?: string | null;
      /** Single bin, when `bins` is empty. */
      bin_id?: string | null;
      bins?: KnitFabricBinInput[];
    }
  | {
      status: "failed";
      action: KnitQcAction;
      reason: string;
    };

/**
 * A fabric line waiting for QC (or a decided one), as read from
 * `knitting_receipt_fabrics` joined to its receipt. Columns added by 0882.
 */
export type KnitReceiptFabricQcRow = {
  id: string;
  receipt_id: string;
  knit_fabric_id: string;
  fabric_item_id: string;
  rolls: number | null;
  net_kg: number;
  store_id: string | null;
  bin_id: string | null;
  lot_no: string | null;
  qc_status: KnitQcStatus;
  qc_action: KnitQcAction | null;
  qc_reason: string | null;
  qc_decided_at: string | null;
  qc_decided_by: string | null;
  /** The Rejection / Replacement DC (`vendor_returns.id`) a failed line went on. */
  vendor_return_id: string | null;
};

/** A row of `knitting_receipt_fabric_bins`. */
export type KnitReceiptFabricBinRow = {
  id: string;
  receipt_fabric_id: string;
  bin_id: string;
  rolls: number | null;
  net_kg: number;
  sort_order: number;
};
