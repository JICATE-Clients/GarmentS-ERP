import { can, requirePermission } from "@/lib/auth/server";
import { hasPermission } from "@/lib/auth/types";
import {
  getGrnReceivingLocations,
  getGrnStoresAndBins,
  getOpenPoLines,
  getReplacementsDue,
  listGrns,
} from "@/lib/purchase/grn-service";
import { GrnScreen } from "./_components/grn-screen";

/**
 * PURCHASE ▸ RECEIVING ▸ GOODS RECEIPTS — the Receiving screen (doc/purchase/grn.md §1,
 * grn-plan.md Phase 2). Pending POs, posted and draft GRNs, and the entry opened from a
 * row. Everything loads in one round: the open PO lines come back already carrying the
 * order, buyer and class the filters read (0778).
 */
export default async function GrnListPage() {
  const user = await requirePermission("materials_purchase", "view");
  const [openPoLines, grns, replacements, receiving, place, canCreateBin] = await Promise.all([
    getOpenPoLines(),
    listGrns(),
    getReplacementsDue(),
    getGrnReceivingLocations(),
    getGrnStoresAndBins(),
    can("masters", "create"),
  ]);

  return (
    /* THE LIST'S HEADER IS THE SAMPLE ENTRY BAND (2026-11-30, Purchase wave), drawn by
       GrnScreen's list. NO FLOATING "← Back" OVER THE OPEN GRN ENTRY (user 2026-11-02,
       screenshot 3961) still holds without a rule here: the open entry replaces the list,
       and the band goes with it. */
    <div className="space-y-4">
      <GrnScreen
        openPoLines={openPoLines}
        grns={grns}
        replacements={replacements}
        locations={receiving.options}
        defaultLocationId={receiving.defaultId}
        // `stores:approve` is the Store Manager key — the one that may authorise an
        // over-receipt. createGrn and the 0620 trigger re-check.
        canCreate={hasPermission(user, "materials_purchase", "create")}
        stores={place.stores}
        bins={place.bins}
        defaultStoreId={place.defaultStoreId}
        processOrders={place.processOrders}
        processors={place.processors}
        canCreateBin={canCreateBin}
      />
    </div>
  );
}
