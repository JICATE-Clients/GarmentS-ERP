import { requirePermission, can } from "@/lib/auth/server";
import { listPurchaseIndents, getOrders } from "@/lib/purchase/extras-service";
import { IndentsClient } from "./indents-client";

export default async function IndentsPage() {
  await requirePermission("materials_purchase", "view");
  const [rows, orders, canCreate] = await Promise.all([
    listPurchaseIndents(),
    getOrders(),
    can("materials_purchase", "create"),
  ]);
  return (
    <IndentsClient rows={rows} orders={orders} canCreate={canCreate} />
  );
}
