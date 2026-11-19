import { notFound } from "next/navigation";
import { can, requirePermission } from "@/lib/auth/server";
import { listDyeShadeOptions } from "@/lib/masters/dye-shade-service";
import { today } from "@/lib/calendar";
import { getKnitOrderOptions } from "@/lib/production/knitting-service";
import { getNextDcCode, getProcessingDraft, listProcessingProcesses, listStageLabels } from "@/lib/process/processing-service";
import { listRateVendors } from "@/lib/process/rate-confirmation-service";
import { ProcessingDeliveryEditor } from "@/components/process/processing-delivery-editor";
import { BackLink } from "@/components/ui/back-link";

/**
 * Process ▸ Processing ▸ Processing Delivery ▸ one draft ▸ Edit (0869, user 2026-11-17). The same editor as
 * New, filled from the saved draft; Save rewrites it in place and clears the MD's previous answer. A
 * delivery that can no longer change (issued, with the MD, a DC raised) says why instead of opening.
 */
export default async function EditProcessingDeliveryPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("stores", "edit");
  const { id } = await params;
  const [draft, choices, processes, stages, vendors, nextDcNo, shades, canAddShade] = await Promise.all([
    getProcessingDraft(id),
    getKnitOrderOptions(),
    listProcessingProcesses(),
    listStageLabels(),
    listRateVendors(),
    getNextDcCode(),
    listDyeShadeOptions(),
    can("masters", "create"),
  ]);
  if (!draft) notFound();
  if (draft.locked) {
    return (
      <div className="space-y-3 p-4">
        <p className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">{draft.locked}</p>
        <BackLink target={{ href: `/process/processing-delivery/${draft.id}`, label: draft.code ?? "the delivery" }} />
      </div>
    );
  }
  return <ProcessingDeliveryEditor orders={choices.orders} processes={processes} stages={stages} vendors={vendors} today={today()} nextDcNo={nextDcNo} shades={shades} canAddShade={canAddShade} draft={draft} />;
}
