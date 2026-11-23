import { requirePermission, can } from "@/lib/auth/server";
import { today } from "@/lib/calendar";
import { PageHeader } from "@/components/ui/page-header";
import { getKnitOrderOptions } from "@/lib/production/knitting-service";
import { listFabricCategories, listFinishingProcesses, listRateConfirmations, listRateVendors, listSubProcesses } from "@/lib/process/rate-confirmation-service";
import { RateConfirmationScreen } from "@/components/process/rate-confirmation-screen";

/**
 * Process ▸ Rate Confirmation (DB 0859). The same `stores` permission every Process screen asks —
 * whoever raises a Knitting Order may see the rates it fills from.
 */
export default async function RateConfirmationsPage() {
  await requirePermission("stores", "view");
  const [rows, vendors, categories, processes, subProcesses, choices, canCreate, canEdit, canDelete] = await Promise.all([
    listRateConfirmations(),
    listRateVendors(),
    listFabricCategories(),
    listFinishingProcesses(),
    listSubProcesses(),
    getKnitOrderOptions(),
    can("stores", "create"),
    can("stores", "edit"),
    can("stores", "delete"),
  ]);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Rate Confirmations"
        description="Job-work vendors' agreed rates — by fabric category (knitting), shade group (dyeing) or process (finishing)"
      />
      <RateConfirmationScreen
        rows={rows}
        vendors={vendors}
        categories={categories}
        processes={processes}
        subProcesses={subProcesses}
        orders={choices.orders.map((o) => ({ id: o.id, order_number: o.order_number }))}
        today={today()}
        perms={{ canCreate, canEdit, canDelete }}
      />
    </div>
  );
}
