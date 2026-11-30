import { requirePermission, can } from "@/lib/auth/server";
import { ListBand } from "@/components/ui/list-band";
import { getGrnStoresAndBins } from "@/lib/purchase/grn-service";
import { listProcessingPendingQcLines } from "@/lib/process/processing-service";
import { ProcessingQcPendingClient } from "./processing-qc-pending-client";

/**
 * PROCESS ▸ PROCESSING ▸ PENDING QC (doc/process/processing-multi-stage-plan.md D4, 0922, user
 * 2026-11-20). Processed fabric received with QC = Pending — counted as back from the processor, but
 * in no stock, no bin and on no bill — until the inspector decides: Pass puts the whole line into the
 * store and bin(s) chosen here and onto the processor's bill, Fail sends it back on a Rejection or
 * Replacement DC. The processing twin of Knitting ▸ Pending QC (0882). Same `stores` permission.
 */
export default async function ProcessingQcPendingPage() {
  await requirePermission("stores", "view");
  const [lines, { stores, bins, defaultStoreId }, canDecide, canCreateBin] = await Promise.all([
    listProcessingPendingQcLines(),
    getGrnStoresAndBins(),
    can("stores", "edit"),
    can("masters", "create"),
  ]);
  return (
    /* The queue's header is the Sample Entry band (2026-11-30, "apply the status bar … globally"). */
    <ListBand title="Pending QC">
      <ProcessingQcPendingClient lines={lines} stores={stores} bins={bins} defaultStoreId={defaultStoreId} canDecide={canDecide} canCreateBin={canCreateBin} />
    </ListBand>
  );
}
