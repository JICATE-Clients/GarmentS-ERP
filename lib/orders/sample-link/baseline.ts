import "server-only";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { getSampleCostingRecordsByIds } from "@/lib/sales/sample-costing/service";
import type { Refusal } from "@/lib/orders/budget/totals";
import { sampleBaselineOfRecord, sampleComparisonOf, type SampleComparison, type SampleStyleLine } from "./baseline-calc";
import type { SampleBaseline } from "./types";

/**
 * THE SAMPLE QUOTE BASELINES FOR A WHOLE APPROVAL QUEUE — the reads behind
 * "Sample Quote vs Order Budget" (spec 2026-11-16). The arithmetic is
 * `baseline-calc.ts`; this file only fetches.
 *
 * A FIXED NUMBER OF READS, WHATEVER THE QUEUE (`order-approval-cards.ts`'s
 * rule): (1) every style line of every order, with its `sample_cost_sheet_id`
 * and PO qty; then, in parallel, (2) every linked costing whole and (3) their
 * Sample Nos. Two round trips for one card or twenty.
 *
 * Two round trips plus the permission test (cached per request). NEVER THROWS. This is enrichment on an approval card: a failed read — and
 * until 0850 is applied the column does not exist — costs the card its sample
 * comparison, never the card. Each order then reads as "no sample linked".
 */
export type SampleBaselineIndex = {
  stylesOf: Map<string, SampleStyleLine[]>;
  baselines: Map<string, SampleBaseline | Refusal>;
};

export async function sampleBaselinesForOrders(orderIds: readonly string[]): Promise<SampleBaselineIndex> {
  const out: SampleBaselineIndex = { stylesOf: new Map(), baselines: new Map() };
  const ids = [...new Set(orderIds.filter(Boolean))];
  if (ids.length === 0) return out;
  try {
    const s = await createClient();
    const { data, error } = await s
      .from("garment_order_amendment_styles")
      .select("amendment_id, sno, style_ref_no, style_description, po_qty, sample_cost_sheet_id")
      .in("amendment_id", ids);
    if (error) throw new Error(error.message);
    type Row = {
      amendment_id: string;
      sno: number;
      style_ref_no: string | null;
      style_description: string | null;
      po_qty: number | string | null;
      sample_cost_sheet_id: string | null;
    };
    const rows = ((data ?? []) as unknown as Row[]).sort((a, b) => a.sno - b.sno);
    for (const r of rows) {
      const qty = r.po_qty == null ? null : Number(r.po_qty);
      const line: SampleStyleLine = {
        style: (r.style_ref_no ?? r.style_description ?? "").trim(),
        qty: qty != null && Number.isFinite(qty) ? qty : null,
        costSheetId: r.sample_cost_sheet_id,
      };
      out.stylesOf.set(r.amendment_id, [...(out.stylesOf.get(r.amendment_id) ?? []), line]);
    }

    const sheetIds = [...new Set(rows.map((r) => r.sample_cost_sheet_id).filter((v): v is string => !!v))];
    if (sheetIds.length === 0) return out;

    /* WHO MAY READ A SAMPLE COSTING. 0688's RLS opens the sample tables to
       `sales:view`; 0851 opens the APPROVED ones to `orders:view` as well. An
       approver holding neither would read the link and then nothing — an empty
       costing that compares as "every cost fell to ₹0". So it is refused in
       words, through the same path as any other unusable baseline. */
    const [salesView, ordersView] = await Promise.all([can("sales", "view"), can("orders", "view")]);
    if (!salesView && !ordersView) {
      const refused = { refused: "Reading the approved sample costing needs Orders or Sales view permission" };
      for (const id of sheetIds) out.baselines.set(id, refused);
      return out;
    }
    const [records, smpRes] = await Promise.all([
      getSampleCostingRecordsByIds(sheetIds),
      s.from("cost_sheets").select("id, approved_at, opportunity:opportunities!opportunity_id(code)").in("id", sheetIds),
    ]);
    if (smpRes.error) console.error("[sample-baseline] sample nos:", smpRes.error.message);
    type Smp = { id: string; approved_at: string | null; opportunity: { code: string | null } | null };
    const smpOf = new Map(((smpRes.data ?? []) as unknown as Smp[]).map((r) => [r.id, r] as const));
    for (const rec of records) {
      const h = smpOf.get(rec.id);
      out.baselines.set(rec.id, sampleBaselineOfRecord(rec, h?.opportunity?.code ?? null, h?.approved_at ?? null));
    }
  } catch (e) {
    console.error("[sample-baseline]", e instanceof Error ? e.message : e);
    return { stylesOf: new Map(), baselines: new Map() };
  }
  return out;
}

/** A budget's comparison, from the queue's one index. Null = no style links a sample. */
export function sampleComparisonForOrders(orderIds: readonly string[], index: SampleBaselineIndex): SampleComparison | null {
  const styles = orderIds.flatMap((id) => index.stylesOf.get(id) ?? []);
  return sampleComparisonOf(styles, (id) => index.baselines.get(id));
}

/** One order's comparison — a single-order caller (e.g. the order's own page). */
export async function sampleBaselineOf(orderId: string): Promise<SampleComparison | null> {
  return sampleComparisonForOrders([orderId], await sampleBaselinesForOrders([orderId]));
}
