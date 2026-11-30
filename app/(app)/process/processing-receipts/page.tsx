import { requirePermission, can } from "@/lib/auth/server";
import { listProcessingDcsToReceive, listProcessingReceipts } from "@/lib/process/processing-service";
import { ProcessingReceiptsScreen } from "@/components/process/processing-receipts-screen";

/**
 * Process ▸ Processing ▸ Fabric Receipt (GRN) — spec §2.1 / §4. Fabric back from a processor, into a
 * store · bin, at the stage the process PRODUCES (0864: a dyeing receipt is stocked Dyed; a chain at its
 * last step's stage; compacting keeps the stage it was sent at). Loss against the allowed % and the
 * processor's draft bill are posted by the receipt itself (0787).
 *
 * One table at a time (screenshot 4244): the DCs still at a processor (Receive opens the receipt form
 * inside this module) or the receipts posted.
 */
export default async function ProcessingReceiptsPage() {
  await requirePermission("stores", "view");
  const [open, receipts, canEdit, canDelete] = await Promise.all([
    listProcessingDcsToReceive(),
    listProcessingReceipts(),
    can("stores", "edit"),
    can("stores", "delete"),
  ]);
  return (
    /* The header is the screen's own band (2026-11-30). */
    <ProcessingReceiptsScreen open={open} receipts={receipts} canEdit={canEdit} canDelete={canDelete} />
  );
}
