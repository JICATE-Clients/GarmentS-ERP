import "server-only";

/**
 * TODAY'S USD → INR, FETCHED LIVE (user 2026-11-27: "auto fetch the USD from current live data").
 *
 * Anthropic bills in USD; the AI Billing page shows our cost in rupees at this rate.
 *
 * - Primary: Frankfurter (European Central Bank reference rate, published each working day, no
 *   key). Fallback: ExchangeRate-API's open endpoint. Only "USD → INR" is sent — no user,
 *   client or usage data ever leaves in the request.
 * - Cached for an hour by Next's fetch cache, so the page does not call out on every load.
 * - Both down → null, and the page says so. A stale or invented rate is never shown as live.
 */

export type UsdInr = { rate: number; asOf: string; source: string };

async function frankfurter(from: string): Promise<UsdInr | null> {
  const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${from}&symbols=INR`, {
    next: { revalidate: 3600 },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { date?: string; rates?: { INR?: number } };
  const rate = Number(j.rates?.INR);
  return Number.isFinite(rate) && rate > 0 && j.date ? { rate, asOf: j.date, source: "ECB" } : null;
}

async function erApi(from: string): Promise<UsdInr | null> {
  const res = await fetch(`https://open.er-api.com/v6/latest/${from}`, {
    next: { revalidate: 3600 },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { result?: string; time_last_update_unix?: number; rates?: { INR?: number } };
  const rate = Number(j.rates?.INR);
  if (j.result !== "success" || !Number.isFinite(rate) || rate <= 0 || !j.time_last_update_unix) return null;
  return { rate, asOf: new Date(j.time_last_update_unix * 1000).toISOString().slice(0, 10), source: "ExchangeRate-API" };
}

export const getUsdInr = () => getInrRate("USD");

/** One unit of `currency` in rupees — Order Entry's Ex-Rate reads it too (2026-12-03). */
export async function getInrRate(currency: string): Promise<UsdInr | null> {
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  for (const src of [frankfurter, erApi]) {
    try {
      const r = await src(currency);
      if (r) return r;
    } catch {
      // try the next source
    }
  }
  return null;
}
