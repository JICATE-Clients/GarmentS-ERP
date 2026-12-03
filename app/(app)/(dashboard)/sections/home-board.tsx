import type { ReactNode } from "react";
import { boardActivity, boardDeliveries, boardFlow, boardNoPo, boardSteps, boardStores, boardSuppliers, boardTiles, boardWeeks } from "@/lib/dashboard/home/board";
import type { DashboardCaps } from "@/lib/dashboard/types";
import type { Got, PeriodDays } from "@/lib/dashboard/home/types";
import { ActivityView, BoardCard, FlowView, NoPoView, RingView, StoresView, SuppliersView, TileRow, WeeksView, type SectionKey, type SectionLook } from "@/components/dashboard/home/board-ui";

/**
 * HOME'S SECTIONS (2026-12-03): the buying chart with the orders ring beside it, then
 * six of uneven size (`HomeSections` places them). One async component each, so the page can stream them; the reads
 * behind them are shared.
 */

export async function BoardTiles({ period }: { period: PeriodDays }) {
  return <TileRow tiles={await boardTiles(period)} />;
}

/** No access: no section. A failed read: the section says so, never an empty one. */
async function Card<T>({ look, load, link, children }: { look: SectionLook; load: Promise<Got<T>>; link?: (data: T) => string | undefined; children: (data: T) => ReactNode }) {
  const got = await load;
  if (!got.ok && got.reason === "access") return null;
  return (
    <BoardCard look={got.ok && link ? { ...look, link: link(got.data) } : look}>
      {got.ok ? children(got.data) : <p className="m-auto text-center text-[14px] text-danger">Could not load this: {got.message ?? "unknown error"}</p>}
    </BoardCard>
  );
}

async function Flow() {
  return (
    <BoardCard look={{ title: "Costing to store", note: "From quote to stock", icon: "trending-up", colour: "#0c8fb3" }}>
      <FlowView steps={await boardFlow()} />
    </BoardCard>
  );
}

export const boardCards = (caps: DashboardCaps): Record<SectionKey, ReactNode> => ({
  weeks: (
    <Card look={{ title: "Buying and receiving", note: "₹ lakh, by week", icon: "chart-column", colour: "#0677b6" }} load={boardWeeks()}>
      {(weeks) => <WeeksView weeks={weeks} />}
    </Card>
  ),
  steps: (
    <Card look={{ title: "Orders by step", note: "Where each order is now", icon: "shirt", colour: "#0d9488", href: "/orders/progress" }} load={boardSteps()}>
      {(d) => <RingView centre={{ label: "Orders", value: String(d.total), sub: "open" }} slices={d.slices} total={d.total} />}
    </Card>
  ),
  nopo: (
    <Card
      look={{ title: "No PO placed", note: "Late, or shipping in 14 days", icon: "triangle-alert", colour: "#dc3f4d", href: "/purchase/requirement-po" }}
      load={boardNoPo()}
      link={(d) => (d.total > d.rows.length ? `View all ${d.total}` : undefined)}
    >
      {(d) => <NoPoView rows={d.rows} />}
    </Card>
  ),
  deliveries: (
    <Card look={{ title: "Supplier deliveries", note: "Against our POs", icon: "truck", colour: "#d97f06", href: "/purchase/orders" }} load={boardDeliveries()}>
      {(d) => <RingView centre={{ label: "Received", value: String(d.slices[0].count), sub: `of ${d.total} POs` }} slices={d.slices} total={d.total} />}
    </Card>
  ),
  suppliers: (
    <Card look={{ title: "Top suppliers", note: "By PO value", icon: "trophy", colour: "#4f5bd5", href: "/purchase/overview" }} load={boardSuppliers()}>
      {(rows) => <SuppliersView rows={rows} />}
    </Card>
  ),
  stores: (
    <Card look={{ title: "Stock by store", note: "Items in each store", icon: "warehouse", colour: "#2c9a4b", href: "/stores/overview" }} load={boardStores()}>
      {(rows) => <StoresView rows={rows} />}
    </Card>
  ),
  flow: <Flow />,
  activity: (
    <Card look={{ title: "Recent activity", note: "Latest first", icon: "activity", colour: "#8b4fc9" }} load={boardActivity(caps)}>
      {(rows) => <ActivityView rows={rows} />}
    </Card>
  ),
});
