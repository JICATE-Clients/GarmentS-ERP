/**
 * PROCESS ▸ RATE CONFIRMATION (DB 0859) — a job-work vendor's agreed rates, confirmed before
 * orders are placed. Spec "Rate Confirmation & Over-Budget Approval System" §2 + §4; plan
 * doc/process/rate-confirmation-plan.md. Phase 2 builds CATEGORY-wise (knitting); the shade
 * (dyeing) and process (finishing) modes share these types and arrive in Phases 3–4.
 */
export type PricingMode = "category" | "shade" | "process";
export const PRICING_LABELS: Record<PricingMode, string> = {
  category: "Category-wise (Knitting)",
  shade: "Colour-wise (Dyeing)",
  process: "Process-wise (Finishing)",
};

/** D4 — the five standard shade groups (spec §5.1), the `shade_group` codes 0859 allows. */
export type ShadeGroup = "white_bleach" | "light_pastels" | "medium_brights" | "dark_extra_dark" | "special_melange";
export const SHADE_GROUPS: { value: ShadeGroup; label: string; hint: string }[] = [
  { value: "white_bleach", label: "White / Bleach", hint: "Optical white, RFD, natural bleach" },
  { value: "light_pastels", label: "Light / Pastels", hint: "Pink, sky blue, cream, light grey, lemon" },
  { value: "medium_brights", label: "Medium / Brights", hint: "Red, royal blue, emerald, orange, turquoise" },
  { value: "dark_extra_dark", label: "Dark / Extra Dark", hint: "Black, navy, bottle green, maroon, charcoal" },
  { value: "special_melange", label: "Special / Melange", hint: "Heather, neon, cationic, sulphur" },
];
export const SHADE_LABEL = Object.fromEntries(SHADE_GROUPS.map((g) => [g.value, g.label])) as Record<ShadeGroup, string>;

/** What a line is priced BY, per mode — the grid's first column. */
export const KEY_LABELS: Record<PricingMode, string> = {
  category: "Fabric Category",
  shade: "Shade Group",
  process: "Process",
};

/** D2 — Price Confirmation's three validities, one vocabulary across both screens. */
export type Validity = "this_order" | "until_date" | "until_further_notice";
export const VALIDITY_LABELS: Record<Validity, string> = {
  this_order: "This Order",
  until_date: "Until a Date",
  until_further_notice: "Until Further Notice",
};

/** D5 — Net = Basic × (1 + GST %). One definition: the screen, the KO and the approval sheet. */
export const netOf = (basic: number, gstPct: number) => Math.round(basic * (1 + gstPct / 100) * 10000) / 10000;
export const DEFAULT_GST_PCT = 5;

export type RateConfirmationLine = {
  id: string;
  category_id: string | null;
  category_name: string | null;
  shade_group: ShadeGroup | null;
  process_id: string | null;
  process_name: string | null;
  /** 0915 — the line's sub-process (DYEING ▸ WITH BIOWASH on a shade line, WASHING ▸ BIOWASH on a
   *  process line). Null = the plain process. Never on a knitting (category) line. */
  sub_category_id: string | null;
  sub_name: string | null;
  /** The line's key, said: the category, the shade group or the process — "[WITH BIOWASH]" appended. */
  key_label: string;
  basic_rate: number;
  gst_rate_pct: number;
  /** The same vendor's previous confirmed Net Rate for this key (same mode) — null when it is the first.
   *  On a REVISION it is the Net Rate of the card it revises (rev_no − 1, or the root), so a rise
   *  against the card being replaced reads at a glance (plan §5.3). */
  previous_net: number | null;
};

export type RateConfirmation = {
  id: string;
  code: string | null;
  vendor_id: string;
  vendor_name: string | null;
  pricing_mode: PricingMode;
  validity: Validity;
  sales_order_id: string | null;
  re_no: string | null;
  valid_until: string | null;
  confirmed_on: string;
  remarks: string | null;
  created_at: string;
  created_by: string | null;
  lines: RateConfirmationLine[];
  /** In force today — not superseded on every line and still within its validity. */
  in_force: boolean;
  /** PHASE 5 — the ROOT card this revises (null on an original), and its number (0 = original). */
  revision_of: string | null;
  rev_no: number;
  /** The root card's code, said on a revision's header ("Revision of RTC/26-27/0001"). */
  revision_of_code: string | null;
  /** The SENT DCs standing on this card (`rate_confirmation_usage_all`) — non-empty = rates locked. */
  used_on: string[];
};

/** "REV-01" for rev 1, null for an original. */
export const revLabel = (revNo: number) => (revNo > 0 ? `REV-${String(revNo).padStart(2, "0")}` : null);

/** The lock sentence, one wording for the row icons, the banner and the editor. */
export const usedReason = (usedOn: readonly string[]) =>
  usedOn.length ? `Used on ${usedOn.join(", ")} — revise it instead` : null;

export type RateConfirmationInput = {
  vendor_id: string;
  pricing_mode: PricingMode;
  validity: Validity;
  sales_order_id: string | null;
  valid_until: string | null;
  confirmed_on: string;
  remarks: string | null;
  /** `key` is the category id, the shade-group code or the process id — by `pricing_mode`;
   *  `sub_category_id` the line's sub-process (0915), null for the plain process. */
  lines: { key: string; sub_category_id: string | null; basic_rate: number; gst_rate_pct: number }[];
};

/** A line's key, whatever the mode — and its sub-process (0915), so "DYEING" and "DYEING [WITH BIOWASH]"
 *  are two keys. Blank when the line names nothing. */
export const lineKeyOf = (l: { category_id: string | null; shade_group: string | null; process_id: string | null; sub_category_id?: string | null }) => {
  const main = l.category_id ?? l.shade_group ?? l.process_id ?? "";
  return main && l.sub_category_id ? `${main}|${l.sub_category_id}` : main;
};

/** A process master's sub-process, for the pickers (0915). `is_dyeing` = offered on a shade (dyeing) card. */
export type SubProcessOption = { id: string; process_id: string; name: string; is_dyeing: boolean };

/** A knitter's category rate in force (`knitting_confirmed_rates`); `sales_order_id` set = "this order" only. */
export type KnitConfirmedRate = {
  category_id: string;
  sales_order_id: string | null;
  basic_rate: number;
  gst_rate_pct: number;
  code: string | null;
};

/** A dyer's shade-group rate in force (0860 `dyeing_confirmed_rates`); `sales_order_id` set = "this order" only. */
export type ShadeConfirmedRate = {
  shade_group: ShadeGroup;
  /** 0915 — null = the plain dyeing rate. */
  sub_category_id: string | null;
  sales_order_id: string | null;
  basic_rate: number;
  gst_rate_pct: number;
  code: string | null;
};

/** A processor's Process-wise rate in force (0862 `process_confirmed_rates`); `sales_order_id` set = "this order" only. */
export type ProcessConfirmedRate = {
  process_id: string;
  /** 0915 — null = the plain process rate. */
  sub_category_id: string | null;
  sales_order_id: string | null;
  basic_rate: number;
  gst_rate_pct: number;
  code: string | null;
};

/** The rate a finishing line takes: this RE's own confirmation first, else the processor's general one.
 *  The SUB-PROCESS MATCHES EXACTLY (0915): a WASHING [BIOWASH] line never takes the plain WASHING rate —
 *  the same rule `rate_card_line_for` applies in the database. */
export function confirmedProcessRateFor(
  rates: readonly ProcessConfirmedRate[],
  processId: string | null | undefined,
  reId: string | null | undefined,
  subId: string | null = null,
) {
  if (!processId) return null;
  const mine = rates.filter((r) => r.process_id === processId && (r.sub_category_id ?? null) === (subId || null));
  return mine.find((r) => !!reId && r.sales_order_id === reId) ?? mine.find((r) => r.sales_order_id == null) ?? null;
}

/** The rate a dyeing line takes: this RE's own confirmation first, else the dyer's general one.
 *  Exact on the sub-process (0915): a WITH BIOWASH dyeing never takes the plain shade rate. */
export function confirmedShadeRateFor(
  rates: readonly ShadeConfirmedRate[],
  shade: ShadeGroup | null | undefined,
  reId: string | null | undefined,
  subId: string | null = null,
) {
  if (!shade) return null;
  const mine = rates.filter((r) => r.shade_group === shade && (r.sub_category_id ?? null) === (subId || null));
  return mine.find((r) => !!reId && r.sales_order_id === reId) ?? mine.find((r) => r.sales_order_id == null) ?? null;
}

/** The rate a KO line takes: this RE's own confirmation first, else the knitter's general one. */
export function confirmedRateFor(rates: readonly KnitConfirmedRate[], categoryId: string | null | undefined, reId: string | null | undefined) {
  if (!categoryId) return null;
  return (
    rates.find((r) => r.category_id === categoryId && !!reId && r.sales_order_id === reId) ??
    rates.find((r) => r.category_id === categoryId && r.sales_order_id == null) ??
    null
  );
}
