import { requirePermission, can } from "@/lib/auth/server";
import { today } from "@/lib/calendar";
import { getOpeningGroupOptions, getOpeningItems, getOpeningStoresAndBins } from "@/lib/stores/opening-stock/service";
import { OpeningStockEditor } from "../_components/opening-stock-editor";
import { listStageLabels } from "@/lib/process/processing-service";

export default async function NewOpeningStockPage() {
  await requirePermission("stores", "create");
  const [items, place, orders, canEdit, canCreateBin, stages] = await Promise.all([
    getOpeningItems(),
    getOpeningStoresAndBins(),
    getOpeningGroupOptions(),
    can("stores", "edit"),
    can("masters", "create"),
    listStageLabels(),
  ]);
  return (
    <OpeningStockEditor
      doc={null}
      lines={[]}
      items={items}
      stores={place.stores}
      bins={place.bins}
      orders={orders}
      initialPlan={null}
      today={today()}
      canEdit={canEdit}
      canCreateBin={canCreateBin}
      stages={stages}
    />
  );
}
