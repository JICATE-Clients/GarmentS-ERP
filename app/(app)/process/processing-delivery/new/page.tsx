import { can, requirePermission } from "@/lib/auth/server";
import { listDyeShadeOptions } from "@/lib/masters/dye-shade-service";
import { today } from "@/lib/calendar";
import { getKnitOrderOptions } from "@/lib/production/knitting-service";
import { getNextDcCode, listProcessingProcesses, listStageLabels } from "@/lib/process/processing-service";
import { listRateVendors } from "@/lib/process/rate-confirmation-service";
import { ProcessingDeliveryEditor } from "@/components/process/processing-delivery-editor";

/** Process ▸ Processing ▸ Processing Delivery ▸ New — the Knitting Order's layout for the processes after it. */
export default async function NewProcessingDeliveryPage() {
  await requirePermission("stores", "create");
  const [choices, processes, stages, vendors, nextDcNo, shades, canAddShade] = await Promise.all([
    getKnitOrderOptions(),
    listProcessingProcesses(),
    listStageLabels(),
    listRateVendors(),
    getNextDcCode(),
    listDyeShadeOptions(),
    can("masters", "create"),
  ]);
  return <ProcessingDeliveryEditor orders={choices.orders} processes={processes} stages={stages} vendors={vendors} today={today()} nextDcNo={nextDcNo} shades={shades} canAddShade={canAddShade} />;
}
