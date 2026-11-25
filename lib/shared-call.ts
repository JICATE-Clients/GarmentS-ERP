/**
 * ONE REQUEST FOR SEVERAL EFFECTS THAT FIRE TOGETHER (2026-11-25).
 *
 * A screen often has several effects on the same trigger (an order picked, a
 * tab opened), each wanting one part of the same answer. Merging them into one
 * effect moves hooks around a large file; leaving them calling separate server
 * actions costs a round trip each, because server actions are QUEUED — one at a
 * time per tab (see `lib/orders/order-tab-reads.ts`).
 *
 * `sharedCall(key, run)` lets each effect stay where it is: the first caller
 * starts `run()`, every caller with the same key in the same commit gets that
 * same promise. Effects of one commit run synchronously one after another, so
 * the entry is dropped on the next macrotask — short enough that a LATER
 * trigger (the same order picked again after an edit) always reads fresh,
 * never a remembered answer. It is a de-duplicator, not a cache.
 *
 * React's StrictMode re-runs effects in development inside that same window,
 * so the re-run shares the promise too rather than asking again.
 */
const inflight = new Map<string, Promise<unknown>>();

export function sharedCall<T>(key: string, run: () => Promise<T>): Promise<T> {
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const p = run();
  inflight.set(key, p);
  setTimeout(() => {
    if (inflight.get(key) === p) inflight.delete(key);
  }, 0);
  return p;
}
