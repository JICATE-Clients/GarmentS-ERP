import Link from "next/link";
import type { HubTab } from "@/lib/orders/ta-hub/view";

/**
 * WHERE A T&A TAB WENT (user 2026-11-26: "we need to enter all the T&A in the
 * separate T&A hub, not inside the entries"). Fabric BOM and Material BOM keep
 * their T&A rail row so an operator who looks for it there is told where it is
 * entered now — one line, and a link straight to this order's tab on the hub.
 */
export function TaHubPointer({
  garmentOrderId,
  tab,
  what,
}: {
  /** The order the editor is on — null until one is picked. */
  garmentOrderId: string | null;
  tab: HubTab;
  /** What is entered there, as the operator calls it ("fabric steps 6–11"). */
  what: string;
}) {
  if (!garmentOrderId) {
    return <p className="text-sm text-muted-foreground">Pick a garment order first — its T&A is entered on the T&A Hub.</p>;
  }
  return (
    <p className="text-sm">
      This order&apos;s {what} are entered on the{" "}
      <Link href={`/orders/ta-hub?open=${garmentOrderId}&tab=${tab}`} className="font-medium text-primary hover:underline">
        T&A Hub
      </Link>
      .
    </p>
  );
}
