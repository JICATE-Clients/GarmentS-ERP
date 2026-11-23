"use client";

import { useState } from "react";
import { Sheet } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { fmtNumber } from "@/lib/format";
import type { KnitQcAction } from "@/lib/production/knitting-qc-types";

/**
 * QC FAILED ON KNITTED FABRIC → REJECTION OR REPLACEMENT (user 2026-11-19). The knitting twin
 * of Purchase's `QcFailedSheet` (components/purchase/qc-failed-sheet.tsx). Not that sheet
 * parameterised, because the two decide different things: a GRN line fails a QTY out of what
 * was received, a knitted fabric line fails WHOLE (0882 `knitting_qc_decide` takes no qty), and
 * the consequences on the cards are the knitter's, not a supplier's. The card markup is the same.
 *
 *   Rejection   — Rejection DC back to the knitter; the kg reopens on the Knitting Order's
 *                 balance, so it can be knitted again.
 *   Replacement — Replacement DC; the knitter re-knits and resends on the same order.
 *
 * Neither is billed; a debit note is raised only if the knitter's bill was already passed.
 * Used by Knitting ▸ Pending QC (Fail) and, once wired, the Fabric Receipt's QC = Failed.
 */
export type KnitQcFailChoice = { action: KnitQcAction; reason: string };

const CHOICES: { value: KnitQcAction; title: string; lines: string[] }[] = [
  {
    value: "rejection",
    title: "Rejection",
    lines: ["Rejection DC sends the fabric back", "The kg reopens on the Knitting Order", "Not billed — debit note only if already billed"],
  },
  {
    value: "replacement",
    title: "Replacement",
    lines: ["Replacement DC sends the fabric back", "The knitter resends on the same order", "Not billed — debit note only if already billed"],
  },
];

/** Render only while open and key it per open, so its state seeds from `initial` each time. */
export function KnitQcFailedSheet({
  description,
  rolls,
  kg,
  initial,
  busy = false,
  onConfirm,
  onClose,
}: {
  description: string;
  rolls: number | null;
  kg: number;
  initial?: KnitQcFailChoice | null;
  /** The caller's save is running — Confirm waits. */
  busy?: boolean;
  onConfirm: (choice: KnitQcFailChoice) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState(initial?.reason ?? "QC FAILED");
  const [action, setAction] = useState<KnitQcAction>(initial?.action ?? "rejection");
  const problem = !reason.trim() ? "Enter a reason" : null;

  return (
    <Sheet
      open
      onClose={onClose}
      size="sm"
      alignToPane
      title="QC Failed"
      footer={
        <div data-focus-region="footer" className="flex items-center justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button disabled={!!problem || busy} onClick={() => onConfirm({ reason: reason.trim(), action })}>
            {busy ? "Saving…" : action === "rejection" ? "Confirm Rejection" : "Confirm Replacement"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm">
          {description}{" "}
          <span className="text-muted-foreground">
            — {rolls != null ? `${rolls} rolls · ` : ""}
            {fmtNumber(kg)} kg, the whole line
          </span>
        </p>
        <Field label="Reason" required w="term" htmlFor="knit-qc-fail-reason" error={problem}>
          <Input id="knit-qc-fail-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div role="radiogroup" aria-label="What happens to the failed fabric" className="grid grid-cols-2 gap-2">
          {CHOICES.map((c) => {
            const on = action === c.value;
            return (
              // button-shape: exempt -- a two-way choice card with three lines of consequence, not an action button
              <button
                key={c.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setAction(c.value)}
                className={
                  "rounded-control border p-3 text-left transition-colors " +
                  (on ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border hover:bg-muted/50")
                }
              >
                <div className="text-sm font-semibold">{c.title}</div>
                <ul className="mt-1 space-y-0.5 text-[11.5px] text-muted-foreground">
                  {c.lines.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </button>
            );
          })}
        </div>
      </div>
    </Sheet>
  );
}
