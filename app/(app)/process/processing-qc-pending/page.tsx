import { requirePermission, can } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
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
    <div className="space-y-4">
      <PageHeader title="Pending QC" description="Processed fabric waiting for inspection — not in stock and not billed until passed." />
      <ProcessingQcPendingClient lines={lines} stores={stores} bins={bins} defaultStoreId={defaultStoreId} canDecide={canDecide} canCreateBin={canCreateBin} />
    </div>
  );
}
