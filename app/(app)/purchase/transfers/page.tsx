import { ListBand } from "@/components/ui/list-band";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePermission, can } from "@/lib/auth/server";
import { buttonClasses } from "@/components/ui/button";
import { listStockTransfers } from "@/lib/stores/stock-transfer-service";
import { StockTransfersList } from "./_components/stock-transfers-list";

/**
 * Purchase ▸ Purchase Store ▸ Stock Transfer (0803). Replaces the old one-item Sheet, whose
 * `transferStock()` wrote the two legs as separate inserts and so could leave half a transfer.
 * Plan: doc/stores/stock-transfer-plan.md.
 */
export default async function StockTransfersPage() {
  await requirePermission("stores", "view");
  const [rows, canCreate, canEdit, canDelete] = await Promise.all([
    listStockTransfers(),
    can("stores", "create"),
    can("stores", "edit"),
    can("stores", "delete"),
  ]);
  return (
    <ListBand
      title="Stock Transfer"
        actions={
          canCreate ? (
            <Link href="/purchase/transfers/new" className={buttonClasses({ size: "md" })}>
              <Plus className="h-4 w-4" aria-hidden />
              Add Stock Transfer
            </Link>
          ) : null
        }
    >
      {/* The list's header is the Sample Entry band (2026-11-30, Purchase wave). */}
      <StockTransfersList rows={rows} canEdit={canEdit} canDelete={canDelete} />
    </ListBand>
  );
}
