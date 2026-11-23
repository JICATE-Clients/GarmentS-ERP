import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { BackLink } from "@/components/ui/back-link";
import { getProcessDc } from "@/lib/stores/process-dc-service";
import { getProductionDcSetup } from "@/lib/stores/production-dc-service";
import { FabricReturnForm } from "@/components/process/fabric-return-form";

/** Process ▸ Processing Store ▸ Fabric Returns ▸ Return — the unprocessed fabric back on one processing DC (0877). */
export default async function ReturnFabricPage({ params }: { params: Promise<{ dcId: string }> }) {
  await requirePermission("stores", "edit");
  const { dcId } = await params;
  const [dc, setup] = await Promise.all([getProcessDc(dcId), getProductionDcSetup()]);
  if (!dc) notFound();
  return (
    <div className="space-y-4">
      <PageHeader
        title={`Return · ${dc.code ?? "Processing DC"}`}
        description="Unprocessed fabric back from the processor — into a store and bin, at the stage it was sent"
        actions={<BackLink target={{ href: "/process/fabric-returns", label: "Fabric Returns" }} />}
      />
      <FabricReturnForm dc={dc} stores={setup.stores} bins={setup.bins} />
    </div>
  );
}
