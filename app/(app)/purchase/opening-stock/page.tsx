import { ListBand } from "@/components/ui/list-band";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePermission, can } from "@/lib/auth/server";
import { buttonClasses } from "@/components/ui/button";
import { listOpeningStocks } from "@/lib/stores/opening-stock/service";
import { OpeningStockList } from "./_components/opening-stock-list";

export default async function OpeningStockPage() {
  await requirePermission("stores", "view");
  const [rows, canCreate, canEdit, canDelete] = await Promise.all([
    listOpeningStocks(),
    can("stores", "create"),
    can("stores", "edit"),
    can("stores", "delete"),
  ]);
  return (
    <ListBand
      title="Opening Stock"
        actions={
          canCreate ? (
            <Link href="/purchase/opening-stock/new" className={buttonClasses({ size: "md" })}>
              <Plus className="h-4 w-4" aria-hidden />
              Add Opening Stock
            </Link>
          ) : null
        }
    >
      {/* The list's header is the Sample Entry band (2026-11-30, Purchase wave). */}
      <OpeningStockList rows={rows} canEdit={canEdit} canDelete={canDelete} />
    </ListBand>
  );
}
