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
