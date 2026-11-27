"use server";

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
