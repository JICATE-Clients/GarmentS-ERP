import { requirePermission, can } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { listProcessingDcsToReceive } from "@/lib/process/processing-service";
import { listFabricReturns } from "@/lib/process/fabric-return-service";
import { FabricReturnsScreen } from "@/components/process/fabric-returns-screen";

/**
 * Process ▸ Processing Store ▸ Fabric Returns (0877, doc/process/processing-store-plan.md gap 4) — fabric
 * a processor sends back UNPROCESSED, into a store · bin at the stage it was sent at, still the RE's.
 * Processed fabric is a Fabric Receipt (GRN); leftover yarn from a knitter is Knitting ▸ Yarn Returns.
 */
export default async function FabricReturnsPage() {
  await requirePermission("stores", "view");
  const [open, returns, canEdit] = await Promise.all([listProcessingDcsToReceive(), listFabricReturns(), can("stores", "edit")]);
  return (
    <div className="space-y-4">
      <PageHeader title="Fabric Returns" description="Unprocessed fabric back from a processor — into store at the stage it was sent" />
      <FabricReturnsScreen open={open} returns={returns} canEdit={canEdit} />
    </div>
  );
}
