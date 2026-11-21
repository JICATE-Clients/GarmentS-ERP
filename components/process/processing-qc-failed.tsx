"use client";

import { useState } from "react";
import { Sheet } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { fmtNumber } from "@/lib/format";

/**
 * QC FAILED ON PROCESSED FABRIC → REJECTION OR REPLACEMENT (doc/process/processing-multi-stage-plan.md
 * D4, user 2026-11-20). The processing twin of `KnitQcFailedSheet` (components/process/knit-qc-failed.tsx):
 * the same card markup and the same whole-line decision (0922 `processing_qc_decide` takes no qty), with
 * the processor's consequences on the cards instead of the knitter's.
 *
 *   Rejection   — the fabric goes to the Rejection store and back to the processor on a Rejection DC.
 *   Replacement — a Replacement DC; the processor re-processes and resends on the same delivery.
 *
 * Neither is billed. Used by the Fabric Receipt's QC = Failed and by Processing ▸ Pending QC (Fail).
 */
export type ProcessingQcAction = "rejection" | "replacement";
export type ProcessingQcFailChoice = { action: ProcessingQcAction; reason: string };

const CHOICES: { value: ProcessingQcAction; title: string; lines: string[] }[] = [
  {
    value: "rejection",
    title: "Rejection",
    lines: ["Rejection DC sends the fabric back", "Held in the Rejection store until it goes", "Not billed"],
  },
  {
    value: "replacement",
    title: "Replacement",
    lines: ["Replacement DC sends the fabric back", "The processor resends on the same delivery", "Not billed"],
  },
];

/** Render only while open and key it per open, so its state seeds from `initial` each time. */
export function ProcessingQcFailedSheet({
  description,
  kg,
  initial,
  busy = false,
  onConfirm,
  onClose,
}: {
  description: string;
  kg: number;
  initial?: ProcessingQcFailChoice | null;
  busy?: boolean;
  onConfirm: (choice: ProcessingQcFailChoice) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState(initial?.reason ?? "QC FAILED");
  const [action, setAction] = useState<ProcessingQcAction>(initial?.action ?? "rejection");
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
          {description} <span className="text-muted-foreground">— {fmtNumber(kg)} kg, the whole line</span>
        </p>
        <Field label="Reason" required w="term" htmlFor="proc-qc-fail-reason" error={problem}>
          <Input id="proc-qc-fail-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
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
