import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { BackLink } from "@/components/ui/back-link";
import { getProcessDc } from "@/lib/stores/process-dc-service";
import { getProductionDcSetup } from "@/lib/stores/production-dc-service";
import { getItems } from "@/lib/purchase/po-service";
import { ProcessReceiptForm } from "@/app/(app)/stores/process-dc/_components/process-receipt-form";

/**
 * Process ▸ Processing ▸ Fabric Receipt (GRN) ▸ Receive — the processed fabric back from one DC, posted
 * WITHOUT leaving the module (it used to open on Purchase ▸ Delivery Challan and return there). The form
 * is the one receipt form every Job Work DC uses (0787: used vs received, loss vs allowed, the draft
 * bill); the fabric lands at the stage the process produces (0864). After posting, back to the GRN list.
 */
export default async function ReceiveProcessedFabricPage({ params }: { params: Promise<{ dcId: string }> }) {
  await requirePermission("stores", "edit");
  const { dcId } = await params;
  const [dc, setup, items] = await Promise.all([getProcessDc(dcId), getProductionDcSetup(), getItems()]);
  if (!dc) notFound();
  return (
    <div className="space-y-4">
      <PageHeader
        title={`Receive · ${dc.code ?? "Processing DC"}`}
        description="Processed fabric back from the processor — into a store and bin, at its new stage"
        actions={<BackLink target={{ href: "/process/processing-receipts", label: "Fabric Receipt (GRN)" }} />}
      />
      <ProcessReceiptForm dc={dc} items={items} stores={setup.stores} bins={setup.bins} home="/process/processing-receipts" />
    </div>
  );
}
