import { requirePermission, can } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { getGrnStoresAndBins } from "@/lib/purchase/grn-service";
import { listKnitPendingQcLines } from "@/lib/production/knitting-qc-service";
import { KnitQcPendingClient } from "./knit-qc-pending-client";

/**
 * PROCESS ▸ KNITTING ▸ PENDING QC (0882, user 2026-11-19). Knitted fabric received with
 * QC = Pending — counted against its Knitting Order, in no stock, no bin and on no bill —
 * until the inspector decides: Pass puts the whole line into the bins chosen here and onto
 * the knitter's bill, Fail sends it back on a Rejection or Replacement DC. The knitting twin
 * of Stores ▸ Pending QC (0791). Same `stores` permission as the other knitting screens.
 */
export default async function KnittingQcPendingPage() {
  await requirePermission("stores", "view");
  const [lines, { stores, bins, defaultStoreId }, canDecide, canCreateBin] = await Promise.all([
    listKnitPendingQcLines(),
    getGrnStoresAndBins(),
    can("stores", "edit"),
    can("masters", "create"),
  ]);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Pending QC"
        description="Knitted fabric waiting for inspection — not in stock and not billed until passed."
      />
      <KnitQcPendingClient
        lines={lines}
        stores={stores}
        bins={bins}
        defaultStoreId={defaultStoreId}
        canDecide={canDecide}
        canCreateBin={canCreateBin}
      />
    </div>
  );
}
