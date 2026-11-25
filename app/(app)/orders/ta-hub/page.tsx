import { requirePermission } from "@/lib/auth/server";
import { listTaHub } from "@/lib/orders/ta-hub/service";
import { TaHubScreen } from "./ta-hub-screen";

/**
 * Orders ▸ Order Management ▸ T&A Hub — every milestone of every open order in
 * one place (client T&A review, 2026-11-25): office work flow, the order
 * ladder, buyer approvals, fabric steps 6–11 and trim steps 12–17.
 *
 * The hub reads what the other screens already own (`lib/orders/ta-hub/
 * service.ts`); the Fabric BOM and Material BOM T&A tabs stay where the
 * client put them on 2026-09-21.
 *
 * `?open=<garment order id>` opens one order.
 */
export const metadata = { title: "T&A Hub" };

export default async function TaHubPage({ searchParams }: { searchParams: Promise<{ open?: string }> }) {
  await requirePermission("orders", "view");
  const sp = await searchParams;
  const list = await listTaHub();
  return <TaHubScreen list={list} openId={sp.open ?? null} />;
}
