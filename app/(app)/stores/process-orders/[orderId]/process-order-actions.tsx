"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { issueProcessOrder, cancelProcessOrder } from "@/lib/stores/process-actions";
import { closeProcessingOrder, deliverProcessingOrder } from "@/lib/process/processing-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import { fmtNumber } from "@/lib/format";
import { today } from "@/lib/calendar";

export function ProcessOrderActions({
  orderId,
  status,
  canEdit,
  rateApproval = null,
  rateNote = null,
  processing = false,
  hasSentDc = false,
  atProcessorKg = 0,
}: {
  orderId: string;
  status: string;
  canEdit: boolean;
  /** 0863 — the MD's answer on rates above the RE budget: null (not asked) / pending / approved / rejected. */
  rateApproval?: string | null;
  rateNote?: string | null;
  /** 0864 — a Processing Delivery (it names its process): Delivery Now and Close apply. */
  processing?: boolean;
  /** A DC of this order has already gone out. */
  hasSentDc?: boolean;
  /** Sent − returned − written off on its DCs: what Close would write off. */
  atProcessorKg?: number;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, startTransition] = useTransition();
  // Hooks above the early return (AGENTS.md).
  const [closing, setClosing] = useState(false);
  const [reason, setReason] = useState("");

  if (!canEdit) return null;

  function handleIssue() {
    startTransition(async () => {
      const result = await issueProcessOrder(orderId);
      if (!result.ok) toastError(result.error);
      else if (result.sentToMd) success("A Net Rate is above the RE budget — sent to the MD for approval. Issue again once approved.");
      else success("Process order issued.");
      router.refresh();
    });
  }

  /** DELIVERY NOW on a saved processing delivery: issue (or the MD) and dispatch its DC from stock. */
  function handleDeliver() {
    startTransition(async () => {
      const result = await deliverProcessingOrder(orderId, today());
      if (!result.ok) toastError(result.error);
      else if (result.sentToMd) success("More than budget — sent to the MD. Deliver once approved.");
      else {
        success("Delivered — the Job Work DC is out.");
        // Same as the editor's Delivery Now (client 2026-11-21): print the DC, then back to the queue.
        if (result.dcId) return router.push(`/stores/process-dc/${result.dcId}/print?print=1`);
      }
      router.refresh();
    });
  }

  function handleClose() {
    startTransition(async () => {
      const result = await closeProcessingOrder(orderId, reason);
      if (!result.ok) return toastError(result.error);
      success(result.writtenOff > 0 ? `Closed — ${fmtNumber(result.writtenOff)} kg written off at the processor` : "Closed — everything came back");
      setClosing(false);
      setReason("");
      router.refresh();
    });
  }

  function handleCancel() {
    startTransition(async () => {
      const result = await cancelProcessOrder(orderId);
      if (result.ok) success("Process order cancelled.");
      else toastError(result.error);
      router.refresh();
    });
  }

  const blockedByMd = rateApproval === "pending" || rateApproval === "rejected";
  const canDeliver = processing && !hasSentDc && (status === "draft" || status === "issued") && !blockedByMd;
  const canClose = processing && ["in_process", "partially_received", "received"].includes(status);

  return (
    <div className="flex flex-wrap items-center gap-2">
      {/* 0863 — the rate approval's state, said where the Issue button is. */}
      {status === "draft" && rateApproval === "pending" ? (
        <p className="w-full rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
          A Net Rate is above the RE&apos;s approved budget — waiting for the MD in My Approvals. It cannot be issued until then.
        </p>
      ) : status === "draft" && rateApproval === "rejected" ? (
        <p className="w-full rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
          The MD did not approve the rates{rateNote ? `: ${rateNote}` : ""}.{" "}
          {processing ? "Edit the draft to a rate within budget and deliver again." : "Cancel this order and raise it at a rate within budget."}
        </p>
      ) : status === "draft" && rateApproval === "approved" ? (
        <p className="w-full rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm text-success">
          The MD approved the rates — {processing ? "deliver it now." : "it can be issued now."}
        </p>
      ) : null}

      {/* A PROCESSING DELIVERY sends its fabric in one click; a general process order keeps Issue. */}
      {canDeliver ? (
        <Button disabled={isPending} onClick={handleDeliver}>
          {isPending ? "Working…" : "Delivery Now"}
        </Button>
      ) : null}
      {status === "draft" && !processing ? (
        <Button disabled={isPending || blockedByMd} onClick={handleIssue}>
          {isPending ? "Issuing..." : "Issue to Processor"}
        </Button>
      ) : null}
      {status === "draft" ? (
        // ONE FILLED BUTTON (AGENTS.md "Buttons"): Delivery Now / Issue is the next step; Cancel is an
        // outline in the danger colour, so the two never read as equal choices (user 2026-11-24).
        <Button variant="outline" className="text-danger" disabled={isPending} onClick={handleCancel}>
          Cancel Order
        </Button>
      ) : null}
      {canClose ? (
        <Button variant="outline" disabled={isPending} onClick={() => setClosing(true)}>
          Close delivery…
        </Button>
      ) : null}

      {status === "issued" && !canDeliver && <p className="text-sm text-muted-foreground">Order issued to processor. Awaiting material issue.</p>}
      {status === "in_process" && <p className="text-sm text-muted-foreground">Fabric at the processor. Awaiting receipt.</p>}
      {["received", "closed", "cancelled"].includes(status) && <p className="text-sm text-muted-foreground">This order is {status}.</p>}

      {/* CLOSE (0866): what is still at the processor is written off; a balance needs a reason. */}
      <ConfirmDialog
        open={closing}
        title="Close this processing delivery?"
        body={
          <div className="space-y-2">
            <p>
              {atProcessorKg > 0.0005
                ? `${fmtNumber(atProcessorKg)} kg is still at the processor. It will be written off as loss and the delivery closes.`
                : "Everything sent has come back. The delivery closes."}
            </p>
            {atProcessorKg > 0.0005 ? (
              <Field label="Reason" required>
                <Input value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
            ) : null}
          </div>
        }
        confirmLabel="Close delivery"
        tone="primary"
        isPending={isPending}
        disabled={atProcessorKg > 0.0005 && !reason.trim()}
        onConfirm={handleClose}
        onCancel={() => {
          setClosing(false);
          setReason("");
        }}
      />
    </div>
  );
}
