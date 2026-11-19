"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { useToast } from "@/components/ui/toast";
import { RowActions } from "@/components/ui/row-actions";
import { deleteKnittingReceipt } from "@/lib/production/knitting-actions";

/**
 * The pencil and bin on a Fabric Receipt / Yarn Return row (0839, 0884). The register is
 * server-rendered, so the one client island is this cell. Delete reverses the posting; EDIT (0884,
 * Fabric Receipts only) opens the entry screen filled — the downstream test is asked there, on
 * open (`knitting_receipt_edit_block` writes-and-rolls-back, too dear to run per row), and the
 * screen goes read-only with its sentence. Both greyed with the reason while the Knitting Order is
 * closed (AGENTS.md "Row actions": hiding is for missing permission only).
 */
export function KnitReceiptRowActions({
  id,
  code,
  orderStatus,
  canDelete,
  canEdit = false,
}: {
  id: string;
  code: string | null;
  orderStatus: string | null;
  canDelete: boolean;
  /** Fabric Receipts with `stores:edit` — a Yarn Return is deleted and re-posted, never edited. */
  canEdit?: boolean;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const { success, error: toastError } = useToast();
  const open = orderStatus === "in_process" || orderStatus === "partially_received";
  return (
    <RowActions
      label={code}
      view={false}
      canEdit={canEdit}
      editHref={`/process/knitting-receipts/new?edit=${id}`}
      editDisabledReason={open ? null : "Its Knitting Order is closed — the receipt is final"}
      canDelete={canDelete}
      deleteDisabledReason={open ? null : "Its Knitting Order is closed — the receipt is final"}
      onDelete={() =>
        startTransition(async () => {
          const res = await deleteKnittingReceipt(id);
          if (res.ok) {
            success(`${code ?? "Receipt"} deleted — its stock was reversed`);
            router.refresh();
          } else toastError(res.error);
        })
      }
    />
  );
}
