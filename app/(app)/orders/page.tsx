import { redirect } from "next/navigation";
import { MousePointerClick } from "lucide-react";
import { requirePermission } from "@/lib/auth/server";
import { MODULE_GROUPS } from "@/lib/nav/module-groups";

/**
 * THE ORDERS MODULE ROOT. The overview has its own address and its own sidebar row
 * (`/orders/overview`, first in `lib/nav/module-groups.ts`, user 2026-11-06).
 *
 * A link carrying a query (`/orders?who=…`) is a deep link to the overview and still goes
 * there with it. A BARE /orders OPENS NOTHING (user 2026-11-28: "order entry open pannalum
 * overview open aaga kudathu, namba open panna than overview open aaganum"; mock
 * https://claude.ai/artifact/4tK4xF8yWpibwZ3juqjYgP): clicking Orders in the rail used to
 * redirect to the overview, which opened its tab unasked. Now the Orders menu shows beside a
 * quiet page and the overview opens only from its own row. `/orders` is a hub route
 * (`isHubRoute`), so landing here adds no workspace tab. Same shape as `/sales`.
 */
export default async function OrdersRootPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v == null ? [] : [v]) q.append(k, x);
  const s = q.toString();
  if (s) redirect(`/orders/overview?${s}`);

  await requirePermission(MODULE_GROUPS["/orders"].module, "view");
  return (
    <div className="grid min-h-[50vh] place-items-center p-6 text-center">
      <div className="grid justify-items-center gap-2 text-muted-foreground">
        <MousePointerClick className="h-8 w-8" aria-hidden />
        <p className="text-sm">Pick a screen from the Orders menu on the left.</p>
      </div>
    </div>
  );
}
