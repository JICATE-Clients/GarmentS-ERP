"use server";

import {
  loadOrderFabricSeed,
  loadOrderPalette,
  loadOrderProduction,
  loadOrderStyleComponents,
} from "@/lib/orders/fabric-bom/actions";
import { loadPatternForFabricBom } from "@/lib/orders/cad-lifecycle/actions";

/**
 * EVERYTHING FABRIC BOM READS WHEN AN ORDER IS PICKED, IN ONE ACTION
 * (2026-11-25, performance audit).
 *
 * Picking an order fired five effects, each calling its own server action.
 * They looked parallel, but SERVER ACTIONS ARE QUEUED — the client sends one,
 * waits for it, then sends the next (see `lib/orders/order-tab-reads.ts`) — so
 * the five ran back to back, ~260 ms each, plus a user load per action. Here
 * they run in parallel on the server, behind one queue slot and one user load
 * (`getAppUser` is memoised per request).
 *
 * THE ISOLATION THE SCREEN ASKED FOR IS KEPT. Its comments record why these
 * were separate reads: a table that fails to read must not block a part of the
 * BOM that never needed it. So every part settles on its own — a throw becomes
 * that part's `{ ok: false }` — and each effect still reads only its own part.
 * Nothing here merges, filters or reorders a result.
 */
export async function loadFabricBomOrderContext(garmentOrderId: string) {
  const fail = (e: unknown) => ({
    ok: false as const,
    error: e instanceof Error ? e.message : "Could not read this order.",
  });
  const [production, palette, decls, seed, pattern] = await Promise.all([
    loadOrderProduction(garmentOrderId).catch(fail),
    loadOrderPalette(garmentOrderId).catch(fail),
    loadOrderStyleComponents(garmentOrderId).catch(fail),
    loadOrderFabricSeed(garmentOrderId).catch(fail),
    loadPatternForFabricBom(garmentOrderId).catch(fail),
  ]);
  return { production, palette, decls, seed, pattern };
}
