import { requirePermission, can } from "@/lib/auth/server";
import { listKnitBalancesToProgram, listKnittingOrders } from "@/lib/production/knitting-service";
import { KnittingOrdersList } from "./_components/knitting-orders-list";

/**
 * Process ▸ Knitting (doc/process/knitting-plan.md, DB 0825). A knitting order is a
 * process order of type knitting, so it answers to the same `stores` permission that
 * Process Orders and Process DC do.
 */
export default async function KnittingHubPage() {
  await requirePermission("stores", "view");
  const [rows, canCreate, canEdit, canDelete, balances] = await Promise.all([
    listKnittingOrders(),
    can("stores", "create"),
    can("stores", "edit"),
    can("stores", "delete"),
    listKnitBalancesToProgram(),
  ]);
  return (
    /* The header (Add Knitting Order, the view switch, search) is the list's own band. */
    <KnittingOrdersList rows={rows} canEdit={canEdit} canDelete={canDelete} balances={balances} canCreate={canCreate} />
  );
}
