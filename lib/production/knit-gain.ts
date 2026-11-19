/**
 * KNITTED FABRIC — GAIN vs TO COME, and the allowed-gain cap (client 2026-11-19, 0881).
 *
 * One programme line (fabric × finish dia × form) is received against its programmed kg.
 * Received MORE than programmed is a GAIN — never a "loss" — and it may run to at most
 * `maxGainPct` % over the programme (Administration ▸ System ▸ Master Rules, default 3 %).
 * The database refuses past the cap in `knitting_receipt_post`; this is the screen's twin, so
 * the operator is stopped while typing rather than after Save.
 */
export const DEFAULT_MAX_FABRIC_GAIN_PCT = 3;

const r3 = (x: number) => Math.round(x * 1000) / 1000;

export type KnitBalance =
  | { kind: "to_come"; kg: number }
  | { kind: "gain"; kg: number; pct: number | null }
  | { kind: "exact"; kg: 0 };

/** Programmed vs received (posted + typed now) for one line, worded the client's way. */
export function knitBalance(programmedKg: number, receivedKg: number): KnitBalance {
  const diff = r3(receivedKg - programmedKg);
  if (diff > 0.0005) return { kind: "gain", kg: diff, pct: programmedKg > 0 ? r3((diff / programmedKg) * 100) : null };
  if (diff < -0.0005) return { kind: "to_come", kg: -diff };
  return { kind: "exact", kg: 0 };
}

/** The most this line may ever receive — programme + the allowed gain %. */
export function knitMaxReceivable(programmedKg: number, maxGainPct: number): number {
  return r3(programmedKg * (1 + maxGainPct / 100));
}

/** The sentence that blocks a row, or null when the weight is within the cap. */
export function knitGainProblem(programmedKg: number, receivedKg: number, maxGainPct: number): string | null {
  const cap = knitMaxReceivable(programmedKg, maxGainPct);
  if (receivedKg <= cap + 0.0005) return null;
  return `At most ${cap} kg on a ${r3(programmedKg)} kg programme (${maxGainPct} % gain allowed)`;
}
