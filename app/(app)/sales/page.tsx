import { redirect } from "next/navigation";
import { MousePointerClick } from "lucide-react";
import { requirePermission } from "@/lib/auth/server";
import { MODULE_GROUPS } from "@/lib/nav/module-groups";

/**
 * THE OPPORTUNITIES PIPELINE IS RETIRED (user 2026-10-06: "update our new
 * sample entry child and remove the old one"). Sample ▸ Sample Entry
 * (`/sales/sample-entry`, 0683) merges the legacy Create Opportunities and
 * Define Styles into one document over the same `opportunities` table.
 *
 * The QUERY IS CARRIED: the ＋ quick action builds `/sales?new=1&a=…`
 * (`SECTION_ACTIONS["/sales"]`), and dropping it would open the list instead
 * of a new entry. The target runs the Sales view gate itself.
 */
export default async function SalesRootRedirectPage({
  searchParams,
}: {
  searchParams: Promise<{ [k: string]: string | string[] | undefined }>;
}) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) {
    for (const one of Array.isArray(v) ? v : v == null ? [] : [v]) q.append(k, one);
  }
  const qs = q.toString();
  if (qs) redirect(`/sales/sample-entry?${qs}`);

  /* A BARE /sales OPENS NOTHING (user 2026-11-28: "sample open panna udaney intha overview
     open aaga vendam … overview touch panna than open aaganum"; mock
     https://claude.ai/artifact/1mr6pQA2nqZ17mKV99RYF7). Clicking Sample in the rail used to
     redirect here to the Overview, which opened its tab unasked. Now the module root is a
     quiet page: the Sample menu shows beside it, and the Overview opens only from its own
     row. `/sales` is a hub route (`isHubRoute`), so landing here adds no workspace tab. */
  await requirePermission(MODULE_GROUPS["/sales"].module, "view");
  return (
    <div className="grid min-h-[50vh] place-items-center p-6 text-center">
      <div className="grid justify-items-center gap-2 text-muted-foreground">
        <MousePointerClick className="h-8 w-8" aria-hidden />
        <p className="text-sm">Pick a screen from the Sample menu on the left.</p>
      </div>
    </div>
  );
}
