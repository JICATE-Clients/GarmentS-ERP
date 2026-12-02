import Link from "next/link";
import { requirePermission } from "@/lib/auth/server";
import {
  getTaCompletions,
  getTaCompletableOrders,
  getBuyerOptions,
} from "@/lib/orders/ta-completion/service";
import { Button } from "@/components/ui/button";
import { TaCompletionScreen } from "./ta-completion-screen";

export default async function TaCompletionPage() {
  await requirePermission("orders", "view");

  const [completions, orders, buyers] = await Promise.all([
    getTaCompletions(),
    getTaCompletableOrders(),
    getBuyerOptions(),
  ]);

  return (
    // THE SAMPLE ENTRY BAND (2026-11-30, Orders wave) — see TaCompletionScreen.
    // The list (and its filter drawer) is a client component — the columns hold
    // cell FUNCTIONS, which cannot cross the server→client boundary.
    <TaCompletionScreen
      orders={orders}
      buyers={buyers}
      rows={completions}
      back={
        <Link href="/orders">
          <Button variant="outline" size="md">
            ← Orders
          </Button>
        </Link>
      }
    />
  );
}
