import type { KnitFabricBinInput } from "@/lib/production/knitting-qc-types";
import { pickedBins, round3, splitBinsProblem, withTailBin, type SplitRow } from "@/lib/purchase/bin-split";

/**
 * KNITTED FABRIC INTO BINS (user 2026-11-19). One fabric line of a knitting Fabric Receipt —
 * or of its Pending QC decision — is put away in one bin or split across several, each bin
 * holding ROLLS and KG. The KG half is the Purchase GRN's rule unchanged
 * (`lib/purchase/bin-split.ts`: Bin 1 takes it all, lower it and a blank row opens for the
 * balance, the bins must hold the line's kg EXACTLY), so this file only adds the rolls.
 *
 * Rolls follow the same shape: a lone bin whose rolls were never typed carries the line's
 * rolls; once split, every bin's rolls are typed and must add up to the line's rolls. A line
 * with no roll count (rolls = 0 / blank) asks for none.
 *
 * Pure — imported by the client control AND the server action, so the screen's refusal and
 * the action's are the same sentence.
 */
export type KnitBinRow = SplitRow & { rolls: string; rollsTyped?: boolean };

/** What is saved per bin — 0882's `KnitFabricBinInput` (`knitting_receipt_fabric_bins`). */
export type KnitBinValue = KnitFabricBinInput;

const num = (s: string) => {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
};

let seq = 0;
export function blankKnitBin(binId = ""): KnitBinRow {
  return { key: `kb${++seq}`, binId, qty: "", rolls: "" };
}

/** Rows to start the editor from — a saved split, or one blank bin. */
export function knitBinRowsFrom(value: readonly KnitBinValue[] | null | undefined): KnitBinRow[] {
  if (!value || value.length === 0) return [blankKnitBin()];
  return value.map((v) => ({
    ...blankKnitBin(v.bin_id),
    qty: String(v.net_kg),
    typed: true,
    rolls: v.rolls == null ? "" : String(v.rolls),
    rollsTyped: true,
  }));
}

/** After any change: the kg half re-shaped as the GRN's, then a lone bin's untyped rolls follow the line. */
export function reshapeKnitBins(rows: readonly KnitBinRow[], kg: number, rolls: number | null): KnitBinRow[] {
  const out = withTailBin(rows, () => blankKnitBin(), kg);
  const picked = pickedBins(out);
  if (picked.length === 1 && !picked[0].rollsTyped && rolls && rolls > 0) {
    return out.map((r) => (r.key === picked[0].key ? { ...r, rolls: String(rolls) } : r));
  }
  return out;
}

/** The split's refusal — null when it holds the line exactly. */
export function knitBinsProblem(rows: readonly KnitBinRow[], kg: number, rolls: number | null): string | null {
  const picked = pickedBins(rows);
  if (kg > 0 && picked.length === 0) return "Pick a bin";
  const kgProblem = splitBinsProblem(rows, kg);
  if (kgProblem) return kgProblem.replace(/^Unallocated ([\d.]+)/, "Unallocated $1 kg");
  if (rolls && rolls > 0) {
    if (picked.some((r) => r.rolls.trim() !== "" && (num(r.rolls) < 0 || !Number.isInteger(num(r.rolls)))))
      return "Rolls must be a whole number";
    const held = picked.reduce((a, r) => a + num(r.rolls), 0);
    if (held !== rolls) return `Bins hold ${held} rolls — must be ${rolls}`;
  }
  return null;
}

/** The picked rows as saved. */
export function knitBinValues(rows: readonly KnitBinRow[]): KnitBinValue[] {
  return pickedBins(rows).map((r) => ({
    bin_id: r.binId,
    net_kg: round3(num(r.qty)),
    rolls: r.rolls.trim() === "" ? null : Math.round(num(r.rolls)),
  }));
}

/** Server-side re-check of a saved split against its line (same rules as the screen). */
export function knitBinValuesProblem(bins: readonly KnitBinValue[], kg: number, rolls: number | null): string | null {
  if (bins.length === 0) return kg > 0 ? "Pick a bin" : null;
  if (new Set(bins.map((b) => b.bin_id)).size !== bins.length) return "A bin is listed twice";
  return knitBinsProblem(knitBinRowsFrom(bins), kg, rolls);
}
