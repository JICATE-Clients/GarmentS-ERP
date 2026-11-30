import Link from "next/link";
import { requirePermission } from "@/lib/auth/server";
import {
  getCancellations,
  getCancellableOrders,
  getBuyerOptions,
} from "@/lib/orders/cancellations/service";
import { Button } from "@/components/ui/button";
import { CancellationsTable } from "./cancellations-table";

export default async function OrderCancellationsPage() {
  await requirePermission("orders", "view");

  const [cancellations, orders, buyers] = await Promise.all([
    getCancellations(),
    getCancellableOrders(),
    getBuyerOptions(),
  ]);

  return (
    // THE SAMPLE ENTRY BAND (2026-11-30, Orders wave): the table draws it.
    <CancellationsTable
      title="Garment Order Cancellation"
      actions={
          /* NO "+ New cancellation" HERE ANY MORE (client 2026-09-22): the
             entry is the table's own first row — see `CancellationsTable`. */
          <Link href="/orders">
            <Button variant="outline" size="md">
              ← Garment Orders
            </Button>
          </Link>
        }
      cancellations={cancellations} orders={orders} buyers={buyers}
    />
  );
}
