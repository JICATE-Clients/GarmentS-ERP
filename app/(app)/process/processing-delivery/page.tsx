import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePermission, can } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { buttonClasses } from "@/components/ui/button";
import { listProcessingDeliveries } from "@/lib/process/processing-service";
import { ProcessingDeliveryList } from "@/components/process/processing-delivery-list";

/**
 * Process ▸ Processing ▸ Processing Delivery (DC) — spec "Dyeing & Processing Delivery Module" §2.1
 * (user 2026-11-17). Every delivery raised for a fabric process after knitting: dyeing, heat setting,
 * compacting, printing … — single or a chain. The register searches and switches by status
 * (`ProcessingDeliveryList`); a delivery opens on its own page. The old Stores ▸ Processing ▸ Process
 * Orders list lands here (decision S2).
 */
export default async function ProcessingDeliveryPage() {
  await requirePermission("stores", "view");
  const [rows, canCreate, canDelete] = await Promise.all([listProcessingDeliveries(), can("stores", "create"), can("stores", "delete")]);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Processing Delivery"
        description="Fabric sent to a processor — dyeing, heat setting, compacting, printing — one process or a chain, one DC"
        actions={
          canCreate ? (
            <Link href="/process/processing-delivery/new" className={buttonClasses({ size: "md" })}>
              <Plus className="h-4 w-4" aria-hidden />
              Add Processing Delivery
            </Link>
          ) : null
        }
      />
      <ProcessingDeliveryList rows={rows} canDelete={canDelete} />
    </div>
  );
}
