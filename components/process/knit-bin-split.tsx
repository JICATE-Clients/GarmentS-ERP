"use client";

import { useState } from "react";
import { CheckCircle2, AlertCircle, X } from "lucide-react";
import { Sheet, type SheetOrigin } from "@/components/ui/sheet";
import { SubSheetFooter } from "@/components/orders/sub-sheet-footer";
import { Input } from "@/components/ui/input";
import { BinPicker } from "@/components/masters/bin-picker";
import { Truncated } from "@/components/ui/truncated";
import { fmtNumber } from "@/lib/format";
import { binBalance, pickedBins } from "@/lib/purchase/bin-split";
import {
  knitBinRowsFrom,
  knitBinsProblem,
  knitBinValues,
  reshapeKnitBins,
  type KnitBinRow,
  type KnitBinValue,
} from "@/lib/production/knit-bin-split";

/**
 * BIN · ROLLS · KG FOR ONE KNITTED FABRIC LINE (user 2026-11-19). The Purchase GRN's bin rows
 * (`components/purchase/store-bin-editor.tsx` `BinRowsEditor`) hold one qty; a knitted fabric
 * is counted twice — rolls and kg — so this is the same rows with a Rolls box added, and the
 * same rule (`lib/purchase/bin-split.ts`): Bin 1 takes the whole kg, lower it and a blank row
 * opens for the balance, the bins must hold the line EXACTLY. The rolls rule is in
 * `lib/production/knit-bin-split.ts`, which the server action re-checks with.
 *
 * Two shapes: `KnitBinRows` bare (inside a form of its own — Knitting ▸ Pending QC's Pass
 * sheet) and `KnitBinSplitSheet`, the `[Split]` sub-detail opened from a receipt line
 * (AGENTS.md "A sub-detail Sheet's size": `sm`, `alignToPane`, `origin`, `SubSheetFooter` —
 * its rows live on the receipt line and the receipt's own Save stores them).
 */

type BinOption = { id: string; code: string; description?: string | null; inactive?: boolean; store_id?: string | null };

/** The store's bins, plus any the split already holds (Disabled rows / 0800). */
function binsOfStore(bins: BinOption[], storeId: string, keep: string[]): BinOption[] {
  return bins.filter((b) => b.store_id === storeId || keep.includes(b.id));
}

export type KnitBinRowsProps = {
  /** Names the line in every label ("Bin 1, 30S SJ 28 DIA"). */
  description: string;
  storeId: string;
  bins: BinOption[];
  rows: KnitBinRow[];
  onRows: (rows: KnitBinRow[]) => void;
  /** The line's kg and rolls — what the bins must hold. */
  kg: number;
  rolls: number | null;
  canCreateBin?: boolean;
  onBinCreated?: (bin: { id: string; code: string; store_id: string | null }) => void;
};

export function KnitBinRows({ description, storeId, bins, rows, onRows, kg, rolls, canCreateBin = false, onBinCreated }: KnitBinRowsProps) {
  const balance = binBalance(rows, kg);
  const problem = knitBinsProblem(rows, kg, rolls);
  const picked = pickedBins(rows);
  const storeBins = binsOfStore(bins, storeId, picked.map((x) => x.binId));
  const askRolls = !!rolls && rolls > 0;
  const patch = (key: string, p: Partial<KnitBinRow>) =>
    onRows(reshapeKnitBins(rows.map((x) => (x.key === key ? { ...x, ...p } : x)), kg, rolls));
  /* REMOVE A BIN (client spec 2026-11-20, Split Bin box): the row goes and the bins re-shape — what it
     held flows back as the balance, onto the end row. Bin 1 is never removed (it is the line's bin). */
  const remove = (key: string) => onRows(reshapeKnitBins(rows.filter((x) => x.key !== key), kg, rolls));
  const cols = askRolls ? "grid-cols-[6rem_4rem_5.5rem_1.75rem]" : "grid-cols-[6rem_5.5rem_1.75rem]";
  /* THE ALLOCATION LINE (client spec 2026-11-20): Allocated X / Y kg and what is left — green when the
     bins hold the line exactly, amber until then. The red problem sentence below stays the refusal. */
  const allocated = Math.max(0, kg - balance);
  const balanced = Math.abs(balance) < 0.0005;

  return (
    <div className="space-y-2">
      <p
        role="status"
        className={`flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-xs font-medium ${
          balanced ? "border-success/40 bg-success-soft text-success" : "border-warning/40 bg-warning-soft text-warning"
        }`}
      >
        <span className="inline-flex items-center gap-1.5">
          {balanced ? <CheckCircle2 className="size-3.5" aria-hidden /> : <AlertCircle className="size-3.5" aria-hidden />}
          <span className="tabular-nums text-foreground">
            Allocated {fmtNumber(allocated)} / {fmtNumber(kg)} kg
          </span>
        </span>
        <span className="tabular-nums">{balanced ? "Balanced" : `${fmtNumber(Math.abs(balance))} kg ${balance > 0 ? "left" : "over"}`}</span>
      </p>
      <div className={`grid ${cols} items-center gap-1.5 text-xs font-medium text-muted-foreground`}>
        <span>Bin</span>
        {askRolls ? <span className="text-right">Rolls</span> : null}
        <span className="text-right">Kg</span>
        <span aria-hidden />
      </div>
      <div className="grid gap-1">
        {rows.map((b, i) => {
          const isTail = !b.binId && picked.length > 0;
          return (
            <div key={b.key} className={`grid ${cols} items-center gap-1.5`}>
              <BinPicker
                label={`Bin ${i + 1}, ${description}`}
                className="min-w-0"
                bins={storeBins}
                storeId={storeId || null}
                value={b.binId}
                canCreate={canCreateBin}
                usedIds={picked.map((x) => x.binId)}
                invalid={isTail && balance > 0}
                onChange={(v) => patch(b.key, { binId: v })}
                onCreated={(nb) => {
                  onBinCreated?.(nb);
                  patch(b.key, { binId: nb.id });
                }}
              />
              {b.binId ? (
                <>
                  {askRolls ? (
                    <Input
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      aria-label={`Bin ${i + 1} rolls, ${description}`}
                      className="text-right tabular-nums"
                      aria-invalid={problem?.includes("rolls") ? true : undefined}
                      value={b.rolls}
                      onChange={(e) => patch(b.key, { rolls: e.target.value, rollsTyped: true })}
                    />
                  ) : null}
                  <Input
                    type="number"
                    min={0}
                    inputMode="decimal"
                    aria-label={`Bin ${i + 1} kg, ${description}`}
                    className="text-right tabular-nums"
                    aria-invalid={problem && !problem.includes("rolls") ? true : undefined}
                    value={b.qty}
                    onChange={(e) => patch(b.key, { qty: e.target.value, typed: true })}
                  />
                </>
              ) : (
                <span className={`${askRolls ? "col-span-2" : ""} text-right text-xs tabular-nums text-muted-foreground`}>
                  {isTail && balance > 0 ? `${fmtNumber(balance)} kg left` : ""}
                </span>
              )}
              {/* Off the Tab path (AGENTS.md "Tab lands on fields"); Ctrl+Del reaches it by its marker. */}
              {i > 0 && b.binId ? (
                <button
                  type="button"
                  data-row-remove
                  tabIndex={-1}
                  aria-label={`Remove bin ${i + 1}, ${description}`}
                  title="Remove this bin"
                  className="grid size-7 place-items-center rounded-control text-muted-foreground hover:bg-danger-soft hover:text-danger"
                  onClick={() => remove(b.key)}
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              ) : (
                <span aria-hidden />
              )}
            </div>
          );
        })}
      </div>
      {/* Only a problem is said — the GRN's bins say nothing while they add up. */}
      {problem && picked.length > 0 ? (
        <p className="text-xs text-danger" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

/** What a receipt line's cell says about its split: `HO-R01 (12 rolls · 240 kg)` or `3 bins`. */
export function knitBinSummary(value: readonly KnitBinValue[], bins: BinOption[]): string {
  if (value.length === 0) return "No bin";
  if (value.length > 1) return `${value.length} bins`;
  const code = bins.find((b) => b.id === value[0].bin_id)?.code ?? "bin";
  const r = value[0].rolls != null ? `${value[0].rolls} rolls · ` : "";
  return `${code} (${r}${fmtNumber(value[0].net_kg)} kg)`;
}

/**
 * The `[Split]` sub-detail. Render it only while open and key it per open
 * (`{open ? <KnitBinSplitSheet key={seq} … /> : null}`), so its rows seed from the line's saved
 * split each time. Rows are local and handed back on Done — Done refuses (SubSheetFooter
 * `blockedReason`) while the bins do not hold the line; Escape and the ✕ always leave,
 * discarding the edit.
 */
export function KnitBinSplitSheet({
  origin,
  onClose,
  description,
  parent = "Fabric Receipt",
  storeId,
  bins,
  value,
  kg,
  rolls,
  canCreateBin,
  onBinCreated,
  onDone,
}: {
  origin?: SheetOrigin | null;
  onClose: () => void;
  description: string;
  parent?: string;
  storeId: string;
  bins: BinOption[];
  value: readonly KnitBinValue[];
  kg: number;
  rolls: number | null;
  canCreateBin?: boolean;
  onBinCreated?: (bin: { id: string; code: string; store_id: string | null }) => void;
  onDone: (value: KnitBinValue[]) => void;
}) {
  const [rows, setRows] = useState<KnitBinRow[]>(() => reshapeKnitBins(knitBinRowsFrom(value), kg, rolls));
  const [added, setAdded] = useState<BinOption[]>([]);
  const problem = knitBinsProblem(rows, kg, rolls);
  return (
    <Sheet
      open
      onClose={onClose}
      title="Split Bin"
      size="sm"
      alignToPane
      origin={origin}
      /* Bin 96 + Rolls 64 + Kg 88 + Remove 28 + 3×6 gap = 294px; + px-5 and the border = 336 → 21rem. */
      maxWidthClass="max-w-[21rem]"
      footer={<SubSheetFooter parent={parent} blockedReason={problem} onDone={() => onDone(knitBinValues(rows))} />}
    >
      <div className="space-y-3">
        <Truncated
          text={`${description} — ${rolls ? `${rolls} rolls · ` : ""}${fmtNumber(kg)} kg`}
          className="block text-[11px] text-muted-foreground"
        />
        <KnitBinRows
          description={description}
          storeId={storeId}
          bins={[...bins, ...added]}
          rows={rows}
          onRows={setRows}
          kg={kg}
          rolls={rolls}
          canCreateBin={canCreateBin}
          onBinCreated={(nb) => {
            setAdded((xs) => [...xs, { id: nb.id, code: nb.code, store_id: nb.store_id }]);
            onBinCreated?.(nb);
          }}
        />
      </div>
    </Sheet>
  );
}
