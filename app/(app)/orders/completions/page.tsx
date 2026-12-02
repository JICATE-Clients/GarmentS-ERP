import Link from "next/link";
import { requirePermission } from "@/lib/auth/server";
import {
  getCompletions,
  getCompletableOrders,
  getBuyerOptions,
} from "@/lib/orders/completions/service";
import { Button } from "@/components/ui/button";
import { CompletionsTable } from "./completions-table";

export default async function OrderCompletionsPage() {
  await requirePermission("orders", "view");

  const [completions, orders, buyers] = await Promise.all([
    getCompletions(),
    getCompletableOrders(),
    getBuyerOptions(),
  ]);

  return (
    // THE SAMPLE ENTRY BAND (2026-11-30, Orders wave): the table draws it.
    <CompletionsTable
      title="Garment Order Completion"
      actions={
          /* NO "+ New completion" HERE ANY MORE (client 2026-09-22, "same this
             changes in completion"): the entry is the table's own first row —
             see `CompletionsTable`, and Cancellation for the history. */
          <Link href="/orders">
            <Button variant="outline" size="md">
              ← Garment Orders
            </Button>
          </Link>
        }
      completions={completions} orders={orders} buyers={buyers}
    />
  );
}
