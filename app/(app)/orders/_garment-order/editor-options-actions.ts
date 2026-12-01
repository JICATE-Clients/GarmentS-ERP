"use server";

import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { loadSqOptions } from "@/lib/orders/amendments/sq-copy";
import { listApprovedSampleCostings } from "@/lib/orders/sample-link/service";

/**
 * THE TWO PICKER LISTS THE GARMENT ORDER EDITOR LOADS WHEN AN ORDER FIRST
 * OPENS, IN ONE ACTION (2026-11-25, performance audit).
 *
 * `sqOptions` (Copy from SQ) and the approved sample costings (Fetch from
 * Approved Sample / Costing) were two effects calling two server actions on
 * the same trigger. Server actions are queued, one at a time per tab, so the
 * second waited for the first — and both sat ahead of the operator's next
 * click. Here they run in parallel on the server behind one queue slot.
 *
 * Each list still settles on its own: a throw becomes that list's
 * `{ ok: false }`, so the sample-costing picker's "could not load" message and
 * the SQ picker are exactly as independent as before.
 */
export async function loadGarmentOrderEditorOptions() {
  const fail = (e: unknown) => ({
    ok: false as const,
    error: e instanceof Error ? e.message : "Could not load this list.",
  });
  const [sq, sampleCostings] = await Promise.all([
    loadSqOptions().catch(fail),
    listApprovedSampleCostings().catch(fail),
  ]);
  return { sq, sampleCostings };
}

/**
 * THE CUSTOMER'S USUAL MERCHANDISER (client 2026-11-28): the merchandiser on
 * that customer's most recent order, offered when the customer is picked on a
 * new order. One row, narrowed to the customer — never a whole-table read.
 */
export async function lastOrderMerchandiserFor(customerId: string): Promise<string | null> {
  if (!(await can("orders", "view"))) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("garment_order_amendments")
    .select("merchandiser_id")
    .eq("customer_id", customerId)
    .not("merchandiser_id", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return (data as { merchandiser_id: string | null }).merchandiser_id;
}

/**
 * THE CUSTOMER'S USUAL CONSIGNEE (client 2026-12-01: "Consignee automatically
 * fetches from the Customer Master / previous buyer records"): the consignee on
 * the first destination line of that customer's most recent order that named
 * one. Two narrowed reads — the newest order, then its lines — never a
 * whole-table read (AGENTS.md "A WHOLE-TABLE READ STOPS AT 1000 ROWS").
 */
export async function lastOrderConsigneeFor(customerId: string): Promise<string | null> {
  if (!(await can("orders", "view"))) return null;
  const supabase = await createClient();
  const { data: orders, error } = await supabase
    .from("garment_order_amendments")
    .select("id")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false })
    .limit(5);
  if (error || !orders?.length) return null;
  const ids = (orders as { id: string }[]).map((o) => o.id);
  const { data: lines, error: lineErr } = await supabase
    .from("garment_order_amendment_quantities")
    .select("amendment_id, sno, consignee_id")
    .in("amendment_id", ids)
    .not("consignee_id", "is", null);
  if (lineErr || !lines?.length) return null;
  // Newest order first, then its first line — `ids` is already newest-first.
  const rows = lines as { amendment_id: string; sno: number | null; consignee_id: string }[];
  for (const id of ids) {
    const mine = rows.filter((r) => r.amendment_id === id).sort((a, b) => (a.sno ?? 0) - (b.sno ?? 0));
    if (mine.length) return mine[0].consignee_id;
  }
  return null;
}
