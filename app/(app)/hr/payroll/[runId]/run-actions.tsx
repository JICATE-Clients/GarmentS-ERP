"use client";

import { useState, useTransition } from "react";
import { Calculator, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import {
  calculatePayroll,
  approvePayroll,
  unapprovePayroll,
  lockPayroll,
  markPaid,
} from "@/lib/hr/payroll-actions";
import type { PayrollStatus } from "@/lib/hr/types";

export function RunActions({
  runId,
  status,
  canEdit,
  canApprove,
  hideCalculate = false,
}: {
  runId: string;
  status: PayrollStatus;
  canEdit: boolean;
  canApprove: boolean;
  /** The empty run shows its own big Calculate in the middle — one job, one button. */
  hideCalculate?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const { success, error } = useToast();
  const [askUnapprove, setAskUnapprove] = useState(false);

  function run(action: () => Promise<{ ok: boolean; error?: string }>) {
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        success("Done");
      } else {
        error(result.error ?? "Something went wrong");
      }
    });
  }

  const canRecalculate = canEdit && (status === "draft" || status === "calculated") && !hideCalculate;
  const canApproveRun = canApprove && status === "calculated";
  const canLock = canApprove && status === "approved";
  const canMarkPaid = canApprove && status === "locked";

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canRecalculate && (
        <Button
          variant={status === "draft" ? "primary" : "outline"}
          disabled={pending}
          onClick={() => run(() => calculatePayroll(runId))}
        >
          <Calculator aria-hidden />
          {pending ? "Calculating…" : status === "draft" ? "Calculate" : "Recalculate"}
        </Button>
      )}
      {canApproveRun && (
        <Button
          disabled={pending}
          onClick={() => run(() => approvePayroll(runId))}
        >
          Approve
        </Button>
      )}
      {/* Approved → back to Calculated, before Lock only (user 2026-12-02). */}
      {canLock && (
        <Button variant="outline" disabled={pending} onClick={() => setAskUnapprove(true)}>
          <Undo2 aria-hidden />
          Unapprove
        </Button>
      )}
      {canLock && (
        <Button
          disabled={pending}
          onClick={() => run(() => lockPayroll(runId))}
        >
          Lock
        </Button>
      )}
      <ConfirmDialog
        open={askUnapprove}
        title="Unapprove this run?"
        body="It goes back to Calculated, so it can be corrected and recalculated. Any advance instalments this run repaid are taken back, and come back when it is approved again."
        confirmLabel="Unapprove"
        tone="primary"
        isPending={pending}
        onCancel={() => setAskUnapprove(false)}
        onConfirm={() => {
          setAskUnapprove(false);
          run(() => unapprovePayroll(runId));
        }}
      />
      {canMarkPaid && (
        <Button
          variant="outline"
          disabled={pending}
          onClick={() => run(() => markPaid(runId))}
        >
          Mark paid
        </Button>
      )}
    </div>
  );
}

/**
 * THE EMPTY RUN'S ONE JOB (user 2026-12-02: "calculate can be bigger, inside of the screen").
 * A draft with no lines has nothing to read yet, so the screen's middle is the Calculate button.
 */
export function CalculateCta({ runId, canEdit, kind }: { runId: string; canEdit: boolean; kind: "staff" | "worker" }) {
  const [pending, startTransition] = useTransition();
  const { success, error } = useToast();
  return (
    <div className="flex flex-col items-center gap-4 px-4 py-12 text-center">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-primary/10 text-primary">
        <Calculator className="h-7 w-7" aria-hidden />
      </span>
      <div className="space-y-1">
        <p className="text-base font-semibold text-foreground">Ready to calculate</p>
        <p className="max-w-md text-sm text-muted-foreground">
          {kind === "staff"
            ? "Each staff member's pay is worked out from this month's attendance and their allowances. You can recalculate any time while it is a draft."
            : "Each worker's pay is worked out from their attendance and piece records. You can recalculate any time while it is a draft."}
        </p>
      </div>
      {canEdit ? (
        <Button
          size="lg"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const r = await calculatePayroll(runId);
              if (r.ok) success("Payroll calculated");
              else error(r.error ?? "Something went wrong");
            })
          }
        >
          <Calculator aria-hidden />
          {pending ? "Calculating… this can take a minute" : "Calculate payroll"}
        </Button>
      ) : (
        <p className="text-xs text-muted-foreground">You can view this run; calculating it needs edit rights on payroll.</p>
      )}
    </div>
  );
}
