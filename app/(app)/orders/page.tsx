import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/server";
import { MODULE_GROUPS } from "@/lib/nav/module-groups";

/**
 * THE ORDERS MODULE ROOT. The overview has its own address and its own sidebar row
 * (`/orders/overview`, first in `lib/nav/module-groups.ts`, user 2026-11-06).
 *
 * A link carrying a query (`/orders?who=…`) is a deep link to the overview and still goes
 * there with it. A bare /orders used to redirect to the overview, which opened its tab
 * unasked; from 2026-11-28 it was a quiet "pick a screen" page instead (user: "order entry
 * open pannalum overview open aaga kudathu, namba open panna than overview open aaganum";
 * mock https://claude.ai/artifact/4tK4xF8yWpibwZ3juqjYgP). The overview still opens only
 * from its own row. `/orders` is a hub route (`isHubRoute`), so the rail click adds no tab
 * of its own. Same shape as `/sales`.
 */
export default async function OrdersRootPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v == null ? [] : [v]) q.append(k, x);
  const s = q.toString();
  if (s) redirect(`/orders/overview?${s}`);

  /* A BARE /orders OPENS ORDER ENTRY (user 2026-11-30, mock
     https://claude.ai/artifact/HoyXsdcLQKbUDJ3qSxVKDH, "apply"). Clicking Orders in
     the rail now lands on Order Entry instead of the blank page. */
  await requirePermission(MODULE_GROUPS["/orders"].module, "view");
  redirect("/orders/garment-orders");
}
