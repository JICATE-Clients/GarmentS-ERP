import type { KnittingOrderStatus } from "@/lib/production/knitting-types";

/* GROUP / ORDER TYPE — the same words the Knitting Orders list's facets use. Declared here rather than
   imported so this report does not depend on that list's in-flight edits; keep the two in step. */
export type KnitReportGroupType = "bulk" | "sample" | "general";
export const KNIT_REPORT_GROUP_LABELS: Record<KnitReportGroupType, string> = { bulk: "Bulk", sample: "Sample", general: "General" };
export type KnitReportOrderType = "re" | "iwo" | "sample";
export const KNIT_REPORT_ORDER_TYPE_LABELS: Record<KnitReportOrderType, string> = { re: "RE", iwo: "IWO", sample: "Sample (SIW)" };

/**
 * KNITTING REPORTS (client spec "Knitting Report Module", 2026-11-19) — the data shape.
 *
 * ONE GRAIN, EVERY REPORT. The base row is one FABRIC LINE of a Knitting Order
 * (`process_order_knit_fabrics`), carrying its order's facets and its own yarn / fabric figures.
 * The eight report views are projections of the same filtered lines — detail rows ARE lines,
 * summary / abstract / valuation rows are lines summed. So the one filter toolbar narrows every
 * report alike, and a KO's totals on the Summary can never disagree with its lines on Detailed.
 *
 * The spec's SQL view named tables this app never had (knitting_programs, yarn_dc_items,
 * fabric_receipt_items, yarn_rates). The real sources, read in TS by `getKnittingReportLines`:
 *   yarn issued   = dc_line_items.sent_qty on DCs that have left, via the yarn row's order line
 *   yarn used / returned / moved / written off = knitting_receipt_yarns by kind
 *   fabric recv'd = knitting_receipt_fabrics.net_kg
 *   yarn rate     = the stock ledger's own value / qty on those DCs (the lot's rate at dispatch)
 */
export type KnitReportLine = {
  /** process_order_knit_fabrics.id */
  id: string;
  ko_id: string;
  ko_no: string | null;
  ko_date: string | null;
  expected_date: string | null;
  status: KnittingOrderStatus;
  knitter: string | null;
  created_by: string | null;
  created_by_name: string | null;
  approved_by_name: string | null;
  group_type: KnitReportGroupType;
  order_type: KnitReportOrderType | null;
  /** RE No — the line's own, else its order's; null for General Work. */
  re_no: string | null;
  /** IWO / SIW code when the order is internal. */
  iwo_code: string | null;
  buyer: string | null;
  fabric: string | null;
  category: string | null;
  finished_dia: string | null;
  knit_dia: string | null;
  gauge: string | null;
  loop_length: number | null;
  programmed_kg: number;
  /** Yarn on DCs that have left, less yarn moved at the knitter onto another KO. */
  yarn_issued_kg: number;
  yarn_used_kg: number;
  yarn_returned_kg: number;
  yarn_written_off_kg: number;
  /** Physically still at the knitter for this line: issued − used − returned − written off (never < 0). */
  yarn_at_knitter_kg: number;
  /** Weighted average ₹/kg of the yarn issued — the ledger rate at dispatch. Null when no rate is known. */
  yarn_rate: number | null;
  fabric_received_kg: number;
  /** Yarn DC numbers and fabric receipt (PRC) numbers behind the figures. */
  ydc_nos: string[];
  grn_nos: string[];
  /** Date of the last fabric receipt — the on-time test. */
  last_receipt_date: string | null;
  /** Days past the delivery date while fabric is still owed (0 when not overdue). */
  days_overdue: number;
  cancelled_at: string | null;
  cancel_reason: string | null;
  cancelled_by_name: string | null;
};

/** The reports, in the order the picker offers them (spec §2 · §3 · §4). */
export type KnitReportKey =
  | "pending-receipt"
  | "register"
  | "cancellation"
  | "pending-ko"
  | "analysis-detailed"
  | "analysis-summary"
  | "abstract"
  | "yarn-value-vendor"
  | "yarn-value-ko";

export const KNIT_REPORTS: { key: KnitReportKey; group: string; label: string; description: string }[] = [
  { key: "pending-receipt", group: "Operational", label: "Pending Knitting Receipt", description: "Fabric still to come back from the knitters, line by line, with days overdue" },
  { key: "register", group: "Operational", label: "Knitting Order Register", description: "Every Knitting Order raised — knitter, order, fabric, dia, programmed kg and status" },
  { key: "cancellation", group: "Operational", label: "Knitting Cancellation", description: "Cancelled Knitting Orders — the kg cancelled, the yarn back, who and why" },
  { key: "pending-ko", group: "Operational", label: "Pending in Knitting Order", description: "Open orders still owing fabric — programmed, delivered, pending and fulfilment %" },
  { key: "analysis-detailed", group: "Analytical", label: "Knitting Analysis — Detailed", description: "Per fabric line: dia, gauge, loop, yarn DCs, fabric GRNs, yarn back and the loss / gain" },
  { key: "analysis-summary", group: "Analytical", label: "Knitting Analysis — Summary", description: "One row per Knitting Order — yarn issued, fabric received, yarn back, balance and variance" },
  { key: "abstract", group: "Analytical", label: "Knitting Analysis Abstract", description: "Per knitter — orders, kg programmed, yarn issued, fabric back, loss % and on-time %" },
  { key: "yarn-value-vendor", group: "Valuation", label: "Yarn Pending in Knitting — by Knitter", description: "Our yarn lying at each knitter and what it is worth" },
  { key: "yarn-value-ko", group: "Valuation", label: "Yarn Pending in Knitting — by KO / RE", description: "Our yarn lying at the knitters, order by order, and what it is worth" },
];

export const isKnitReportKey = (v: unknown): v is KnitReportKey => KNIT_REPORTS.some((r) => r.key === v);
