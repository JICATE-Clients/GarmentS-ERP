import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { BackLink } from "@/components/ui/back-link";
import { getProcessDc } from "@/lib/stores/process-dc-service";
import { getProductionDcSetup } from "@/lib/stores/production-dc-service";
import { getItems } from "@/lib/purchase/po-service";
import { getProcessingReceiptSheet } from "@/lib/process/processing-service";
import { ProcessingReceiptForm } from "@/components/process/processing-receipt-form";

/**
 * Process ▸ Processing ▸ Fabric Receipt (GRN) ▸ Receive — the processed fabric back from one DC, posted
 * WITHOUT leaving the module. Since 2026-11-20 (doc/process/processing-multi-stage-plan.md) it has its
 * own form: a chain DC's per-step weights (D2), QC per line and a bin split (D4). The general Job Work
 * form (Stores ▸ Process DC) is unchanged. The fabric lands at the stage the process produces (0864).
 */
export default async function ReceiveProcessedFabricPage({ params }: { params: Promise<{ dcId: string }> }) {
  await requirePermission("stores", "edit");
  const { dcId } = await params;
  const [dc, sheet, setup, items] = await Promise.all([getProcessDc(dcId), getProcessingReceiptSheet(dcId), getProductionDcSetup(), getItems()]);
  if (!dc) notFound();
  const steps =
    sheet?.chain_type === "multiple"
      ? sheet.steps.map((s) => ({ sno: s.sno, process_id: s.process_id, process_name: s.process_name, loss_pct_allowed: s.loss_pct }))
      : [];
  // 0927: each DC line weighs ITS OWN steps (a fabric line's route), keyed by DC line.
  const lineSteps =
    sheet?.chain_type === "multiple"
      ? Object.fromEntries(sheet.lines.map((l) => [l.dc_line_id, l.stages.map((s) => ({ sno: s.sno, process_id: s.process_id, process_name: s.process_name, loss_pct_allowed: s.loss_pct_allowed }))]))
      : undefined;
  // 0930: flat-knit DC lines — they come back in pieces and kg, size by size.
  const flat = sheet
    ? Object.fromEntries(sheet.lines.filter((l) => l.is_flat_knit).map((l) => [l.dc_line_id, l.sent_sizes]))
    : undefined;
  return (
    <div className="space-y-4">
      <PageHeader
        title={`Receive · ${dc.code ?? "Processing DC"}`}
        description="Processed fabric back from the processor — weighed step by step, QC'd, into a store and bin at its new stage"
        actions={<BackLink target={{ href: "/process/processing-receipts", label: "Fabric Receipt (GRN)" }} />}
      />
      <ProcessingReceiptForm dc={dc} items={items} stores={setup.stores} bins={setup.bins} steps={steps} lineSteps={lineSteps} flat={flat} home="/process/processing-receipts" />
    </div>
  );
}
