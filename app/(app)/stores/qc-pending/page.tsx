import { requirePermission, can } from "@/lib/auth/server";
import { ListBand } from "@/components/ui/list-band";
import { getGrnStoresAndBins, listPendingQcLines } from "@/lib/purchase/grn-service";
import { QcPendingClient } from "./qc-pending-client";

/**
 * STORES ▸ PENDING QC (0791, user 2026-11-02). Goods posted on a GRN with QC = Pending
 * sit here — counted against their PO, but in no stock, no bin and on no bill — until the
 * inspector decides: Passed qty goes to the bin chosen here and is billed, Failed qty goes
 * back on a Rejection or Replacement DC.
 */
export default async function QcPendingPage() {
  await requirePermission("stores", "view");
  const [lines, { stores, bins, defaultStoreId }, canDecide, canDecidePurchase, canCreateBin] = await Promise.all([
    listPendingQcLines(),
    getGrnStoresAndBins(),
    can("stores", "edit"),
    can("materials_purchase", "edit"),
    can("masters", "create"),
  ]);
  return (
    /* The queue's header is the Sample Entry band (2026-11-30, "apply the status bar … globally"). */
    <ListBand title="Pending QC">
      <QcPendingClient
        lines={lines}
        stores={stores}
        bins={bins}
        defaultStoreId={defaultStoreId}
        canDecide={canDecide || canDecidePurchase}
        canCreateBin={canCreateBin}
      />
    </ListBand>
  );
}
