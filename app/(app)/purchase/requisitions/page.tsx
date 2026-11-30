import { requirePermission, can } from "@/lib/auth/server";
import { listRequisitions, getStoreOptions } from "@/lib/stores/extras-service";
import { RequisitionsClient } from "./requisitions-client";

export default async function RequisitionsPage() {
  await requirePermission("stores", "view");
  const [rows, stores, canCreate] = await Promise.all([
    listRequisitions(),
    getStoreOptions(),
    can("stores", "create"),
  ]);
  return (
    <RequisitionsClient rows={rows} stores={stores} canCreate={canCreate} />
  );
}
