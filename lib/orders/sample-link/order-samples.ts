import "server-only";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { getSampleCostingRecordsByIds } from "@/lib/sales/sample-costing/service";
import type { CostingRecord } from "@/lib/sales/sample-costing/types";

/**
 * THE APPROVED SAMPLE COSTINGS AN ORDER'S STYLE LINES WERE BASED ON — the one
 * read behind Material BOM ▸ "Fill from Approved Sample" and the Order Budget's
 * sample default rates (spec 2026-11-16).
 *
 * Two round trips whatever the order count: (1) every style line of every order
 * with its `sample_cost_sheet_id` (0850); then, in parallel, (2) each linked
 * costing WHOLE through `getSampleCostingRecordsByIds` — the same loader the
 * Sample Costing editor and the MD comparison read, so a costing means the same
 * thing on all three — and (3) the Sample Nos for the "from sample" label.
 *
 * A FAILED READ IS AN ERROR, NOT "NO SAMPLE". Until 0850 is applied the column
 * does not exist and step (1) fails; that comes back as `ok: false` with the
 * reason, and each caller decides how loud to be about it (the BOM button
 * toasts it, the budget logs it — a default rate is a convenience there).
 *
 * THE SAMPLE TABLES ARE `sales:view`-GATED (0688 RLS), and 0851 opens the
 * APPROVED ones to `orders:view` too. A user with neither would read the link
 * and then an EMPTY costing — trims "none", every rate blank — which is
 * indistinguishable from a real answer. So that case is refused with a
 * sentence instead of being read through.
 */
export type OrderStyleSample = {
  garment_order_id: string;
  /** The style line's ref, trimmed and upper-cased (`styleKey`'s shape). */
  style_ref_no: string;
  cost_sheet_id: string;
};

export type OrderSampleCostings = {
  /** Only the style lines that ARE linked, in line order per order. */
  links: OrderStyleSample[];
  /** Every style ref of each order, linked or not — what "every style of the
   *  order uses it" is asked against. */
  stylesOf: Record<string, string[]>;
  records: Record<string, CostingRecord>;
  /** "SMP/26-27/0042 · CST/26-27/0007 r2" per cost sheet, for the label. */
  labels: Record<string, string>;
};

const key = (v: string | null | undefined) => (v ?? "").trim().toUpperCase();

export async function loadOrderSampleCostings(
  garmentOrderIds: readonly string[],
): Promise<{ ok: true; data: OrderSampleCostings } | { ok: false; error: string }> {
  const empty: OrderSampleCostings = { links: [], stylesOf: {}, records: {}, labels: {} };
  const ids = [...new Set(garmentOrderIds.filter(Boolean))];
  if (ids.length === 0) return { ok: true, data: empty };
  const s = await createClient();

  const { data, error } = await s
    .from("garment_order_amendment_styles")
    .select("amendment_id, sno, style_ref_no, sample_cost_sheet_id")
    .in("amendment_id", ids);
  if (error) return { ok: false, error: `Could not read the order's sample links: ${error.message}` };
  type Row = { amendment_id: string; sno: number; style_ref_no: string | null; sample_cost_sheet_id: string | null };
  const rows = ((data ?? []) as unknown as Row[]).sort((a, b) => a.sno - b.sno);

  const out: OrderSampleCostings = { links: [], stylesOf: {}, records: {}, labels: {} };
  for (const r of rows) {
    const ref = key(r.style_ref_no);
    if (ref) (out.stylesOf[r.amendment_id] ??= []).push(ref);
    if (r.sample_cost_sheet_id) {
      out.links.push({ garment_order_id: r.amendment_id, style_ref_no: ref, cost_sheet_id: r.sample_cost_sheet_id });
    }
  }
  const sheetIds = [...new Set(out.links.map((l) => l.cost_sheet_id))];
  if (sheetIds.length === 0) return { ok: true, data: out };

  // 0851 opens APPROVED sample costings to `orders:view`; `sales:view` still reads every costing.
  const [salesView, ordersView] = await Promise.all([can("sales", "view"), can("orders", "view")]);
  if (!salesView && !ordersView) {
    return {
      ok: false,
      error: "This order is based on an approved sample, but reading a sample costing needs Orders or Sales view permission",
    };
  }

  let records: CostingRecord[];
  try {
    records = await getSampleCostingRecordsByIds(sheetIds);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not load the sample costing" };
  }
  const { data: heads, error: hErr } = await s
    .from("cost_sheets")
    .select("id, code, version, opportunity:opportunities!opportunity_id(code)")
    .in("id", sheetIds);
  if (hErr) return { ok: false, error: `Could not read the sample costing numbers: ${hErr.message}` };
  type Head = { id: string; code: string | null; version: number | null; opportunity: { code: string | null } | null };
  for (const h of (heads ?? []) as unknown as Head[]) {
    const costing = h.code ? `${h.code}${h.version && h.version > 1 ? ` r${h.version}` : ""}` : null;
    out.labels[h.id] = [h.opportunity?.code, costing].filter(Boolean).join(" · ") || "Approved sample";
  }
  for (const r of records) out.records[r.id] = r;

  const missing = sheetIds.filter((id) => !out.records[id]);
  if (missing.length) {
    return {
      ok: false,
      error: `${missing.length} linked sample costing${missing.length === 1 ? "" : "s"} could not be read`,
    };
  }
  return { ok: true, data: out };
}
