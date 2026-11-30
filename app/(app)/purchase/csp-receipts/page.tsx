import { requirePermission, can } from "@/lib/auth/server";
import { listCspReceipts, getStoreOptions, getBuyers } from "@/lib/stores/extras-service";
import { CspReceiptsClient } from "./csp-receipts-client";

export default async function CspReceiptsPage() {
  await requirePermission("stores", "view");
  const [rows, stores, buyers, canCreate] = await Promise.all([
    listCspReceipts(),
    getStoreOptions(),
    getBuyers(),
    can("stores", "create"),
  ]);
  return (
    <CspReceiptsClient rows={rows} stores={stores} buyers={buyers} canCreate={canCreate} />
  );
}
