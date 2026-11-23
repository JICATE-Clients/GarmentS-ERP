/**
 * PLACED KG OF A KNITTING ORDER FABRIC LINE (0884, client 2026-11-19, decisions D1 + D3 in
 * doc/process/knitting-reopen-plan.md) — what the line holds against its RE's Fabric BOM. The RE's
 * To Program balance is BOM kg − Σ placed kg (short-close unchanged), and every reader of that
 * balance — the KO editor's picker, the To Program list, the save guard — calls THIS function.
 *
 *  - draft                                         → 0 (a draft is not placed);
 *  - open (issued · in_process · partially_received · received)
 *                                                  → programmed − returned-fabric-equivalent,
 *                                                    never below the fabric already received;
 *  - closed · cancelled                            → the fabric received (QC-failed excluded).
 *
 * The returned-fabric-equivalent turns yarn that left this KO — returned to our store, or moved
 * at the knitter onto another KO (0833, kind `transferred`) — into fabric kg at the line's own
 * ratio: back_yarn_kg × programmed_kg ÷ Σ required_kg of the line's yarns. A line with no yarn
 * requirement (By Vendor) has nothing to return and keeps its program.
 *
 * Pure: no I/O, so the service and the action agree by construction.
 */
export type KnitPlacedLine = {
  status: string;
  programmed_kg: number;
  /** Σ required_kg of the line's yarns (process_order_knit_yarns). */
  yarn_required_kg: number;
  /** Σ knitting_receipt_yarns.qty_kg of kind returned + transferred on the line's yarns. */
  yarn_back_kg: number;
  /** Net fabric received on the line, QC-failed lines excluded. */
  fabric_received_kg: number;
};

const OPEN = new Set(["issued", "in_process", "partially_received", "received"]);
const ENDED = new Set(["closed", "cancelled"]);

export function knitPlacedKg(l: KnitPlacedLine): number {
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const received = Math.max(0, l.fabric_received_kg);
  if (ENDED.has(l.status)) return r3(received);
  if (!OPEN.has(l.status)) return 0;
  const programmed = Math.max(0, l.programmed_kg);
  const equiv = l.yarn_required_kg > 0.0005 ? (Math.max(0, l.yarn_back_kg) * programmed) / l.yarn_required_kg : 0;
  return r3(Math.max(programmed - equiv, received));
}

/** Receipt-fabric rows as PostgREST hands them back, before AND after 0882 (qc_status absent before). */
export type KnitReceivedRow = { net_kg: number | string | null; qc_status?: string | null };

/** Net fabric received on a line: QC-failed rows are not fabric we hold (0882). */
export function knitReceivedKg(rows: readonly KnitReceivedRow[] | null | undefined): number {
  return (rows ?? []).reduce((t, r) => (r.qc_status === "failed" ? t : t + (r.net_kg == null || r.net_kg === "" ? 0 : Number(r.net_kg))), 0);
}

/** Yarn that left the line's yarns — returned or moved to another KO. */
export function knitYarnBackKg(rows: readonly { kind: string; qty_kg: number | string | null }[] | null | undefined): number {
  return (rows ?? []).reduce((t, r) => (r.kind === "returned" || r.kind === "transferred" ? t + Number(r.qty_kg ?? 0) : t), 0);
}
