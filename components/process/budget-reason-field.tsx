"use client";

import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { NO_BUDGET_REASON, OTHER_REASON, PROCESS_BUDGET_REASONS } from "@/lib/process/budget-reasons";

/**
 * THE "MORE THAN BUDGET" REASON (client 2026-11-21) — shown only while a line is above its budget (or has
 * none), required before Issue / Delivery Now, never blocking the save. The pick is a short list; OTHER
 * asks for the words. The MD reads it on the rate card in My Approvals.
 */
export function BudgetReasonField({
  id,
  pick,
  note,
  onPick,
  onNote,
  noBudgetOnly = false,
  readOnly = false,
}: {
  id: string;
  pick: string;
  note: string;
  onPick: (v: string) => void;
  onNote: (v: string) => void;
  /** Every flagged line has NO approved budget — the reason is that, and only a note may be added. */
  noBudgetOnly?: boolean;
  readOnly?: boolean;
}) {
  const options = noBudgetOnly ? [NO_BUDGET_REASON] : [...PROCESS_BUDGET_REASONS, NO_BUDGET_REASON, OTHER_REASON];
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-danger/30 bg-danger/5 px-3 py-2">
      <span className="self-center text-sm font-semibold text-danger">More than budget — goes to the MD</span>
      <Field label="Reason" required w="party" htmlFor={`${id}-pick`}>
        <Select id={`${id}-pick`} required disabled={readOnly} value={pick} onChange={(e) => onPick(e.target.value)}>
          <option value=""></option>
          {options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={pick === OTHER_REASON ? "Say why" : "Note"} required={pick === OTHER_REASON} w="name" htmlFor={`${id}-note`}>
        <Input id={`${id}-note`} readOnly={readOnly} required={pick === OTHER_REASON} value={note} onChange={(e) => onNote(e.target.value)} />
      </Field>
    </div>
  );
}
