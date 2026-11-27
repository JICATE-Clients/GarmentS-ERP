import type { OrderDocumentLoad } from "@/lib/orders/amendments/order-document";

/**
 * THE BROWSER'S WAY TO OPEN ONE GARMENT ORDER (2026-11-25) — a GET of
 * `/api/orders/<id>/document`, which runs beside any server action in flight
 * rather than queueing behind it (`lib/orders/order-tab-reads.ts`, cause 2).
 *
 * Two things it does, and one it deliberately does not:
 *
 * - ONE REQUEST PER ORDER IN FLIGHT. A hover prefetch and the click a moment
 *   later share it.
 * - A PREFETCHED ANSWER IS KEPT FOR `FRESH_MS` ONLY — long enough to cover the
 *   gap between pointing at a row and clicking it, short enough that the
 *   editor never opens on a copy another operator has since saved over.
 * - IT IS NEVER REMEMBERED BEYOND THAT. Unlike the T&A / CAD tab reads, this
 *   is the document the operator edits and saves back whole; a remembered
 *   copy painted first would be the one thing worse than a short wait.
 *
 * A refusal or a failure is returned, never kept, so the next try asks again.
 */
const FRESH_MS = 10_000;
const entries = new Map<string, { at: number; p: Promise<OrderDocumentLoad> }>();

export function readOrderDocument(orderId: string): Promise<OrderDocumentLoad> {
  const hit = entries.get(orderId);
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.p;
  const p = fetch(`/api/orders/${orderId}/document`, { cache: "no-store", credentials: "same-origin" })
    .then(async (res) => {
      const body = (await res.json().catch(() => null)) as OrderDocumentLoad | null;
      return body ?? { ok: false as const, error: `the server answered ${res.status}` };
    })
    .catch((e: unknown): OrderDocumentLoad => ({
      ok: false,
      error: `This order could not be opened: ${e instanceof Error ? e.message : String(e)}`,
    }))
    .then((v) => {
      if (!v.ok) entries.delete(orderId);
      return v;
    });
  entries.set(orderId, { at: Date.now(), p });
  return p;
}

/** Start reading an order the pointer is resting on. Fire-and-forget. */
export function prefetchOrderDocument(orderId: string): void {
  void readOrderDocument(orderId);
}

/** Forget what was read for this order — after it is saved or deleted. */
export function forgetOrderDocument(orderId: string): void {
  entries.delete(orderId);
}
