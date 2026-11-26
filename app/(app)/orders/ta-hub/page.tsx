import { requirePermission } from "@/lib/auth/server";
import { listTaHub } from "@/lib/orders/ta-hub/service";
import { parseHubTab } from "@/lib/orders/ta-hub/view";
import { GarmentOrderScreen } from "../_garment-order/garment-order-screen";
import { loadGarmentOrderProps } from "../_garment-order/loader";
import { TaHubScreen } from "./ta-hub-screen";

/**
 * Orders ▸ Order Management ▸ T&A Hub — every milestone of every open order in
 * one place (client T&A review, 2026-11-25): office work flow, the order
 * ladder, buyer approvals, fabric steps 6–11 and trim steps 12–17.
 *
 * THE T&A IS ENTERED HERE (user 2026-11-26: "we need to enter all the T&A in
 * the separate T&A hub, not inside the entries"). An open order has four tabs:
 *   - All milestones — the read-across, Done / Delayed (`?tab` absent);
 *   - Order T&A — Order Entry's own T&A section (Work Flow · Activity ·
 *     Approval), embedded with `taOnly` so it saves only the T&A
 *     (`saveOrderTa`) — never a copy of the editor;
 *   - Fabric — steps 6–11, the panel Fabric BOM used to host;
 *   - Trims — steps 12–17, the panel Material BOM used to host.
 *
 * `?open=<garment order id>` opens one order, `&tab=` picks the tab. Order
 * Entry's props are loaded only for the Order T&A tab — they are the heaviest
 * read on the page and nothing else needs them.
 */
export const metadata = { title: "T&A Hub" };

export default async function TaHubPage({
  searchParams,
}: {
  searchParams: Promise<{ open?: string; tab?: string }>;
}) {
  await requirePermission("orders", "view");
  const sp = await searchParams;
  const openId = sp.open ?? null;
  const tab = parseHubTab(sp.tab);
  const [list, orderProps] = await Promise.all([
    listTaHub(),
    openId && tab === "order" ? loadGarmentOrderProps() : Promise.resolve(null),
  ]);
  const orderEditor =
    orderProps && openId ? (
      <GarmentOrderScreen
        {...orderProps}
        taOnly
        embed={{ id: openId, returnHref: `/orders/ta-hub?open=${openId}`, section: "ta" }}
      />
    ) : null;
  return <TaHubScreen list={list} openId={openId} tab={tab} orderEditor={orderEditor} />;
}
