import { redirect } from "next/navigation";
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

  /* A BARE /sales OPENS SAMPLE ENTRY (user 2026-11-30, mock
     https://claude.ai/artifact/HoyXsdcLQKbUDJ3qSxVKDH, "apply"). From 2026-11-28 it was a
     quiet "pick a screen" page, so that the Overview stopped opening unasked
     (mock https://claude.ai/artifact/1mr6pQA2nqZ17mKV99RYF7). That decision still holds:
     the Overview opens only from its own row. What changed is that clicking Sample in the
     rail now lands on the screen the work starts on, not on a blank page. `/sales` is a hub
     route (`isHubRoute`), so the rail click adds no tab of its own, and the tab bar
     registers Sample Entry where it lands. */
  await requirePermission(MODULE_GROUPS["/sales"].module, "view");
  redirect("/sales/sample-entry");
}
