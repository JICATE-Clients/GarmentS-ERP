import { redirect } from "next/navigation";
import { canViewHref, requirePermission } from "@/lib/auth/server";
import { MODULE_GROUPS } from "@/lib/nav/module-groups";

/**
 * The HR & Payroll module root.
 *
 * A BARE /hr OPENS WORKERS (user 2026-11-30, mock
 * https://claude.ai/artifact/UjRZKtXv17tYh8a2LMfrdn, "apply": "hr la dashbord
 * open aaga kudathu, hr open aanathum workers open aaganum"). Clicking HR &
 * Payroll in the rail used to land on the module's card page, one step short of
 * the screen the work starts on. It now goes straight to People ▸ Workers; the
 * Dashboard stays in the HR menu and opens only from its own row. Same shape as
 * `/orders` (→ Order Entry) and `/sales` (→ Sample Entry). `/hr` is a hub route
 * (`isHubRoute`), so the rail click adds no workspace tab of its own.
 *
 * The cards this page drew (`ModuleHub`) are not lost: the same registry
 * (`lib/nav/module-groups.ts`) still feeds the sidebar, each sub-module's own
 * hub page and nav search.
 */
export default async function HrPage() {
  await requirePermission(MODULE_GROUPS["/hr"].module, "view");
  redirect(await hrLanding());
}

/**
 * WORKERS, OR THE FIRST HR SCREEN THIS PERSON MAY OPEN (user 2026-11-30: an HR
 * user granted Attendance, Staff and four more screens, but not Workers, clicked
 * HR & Payroll and was bounced to Home with "You don't have permission to open
 * HR & Payroll"). The menu showed the module because some HR screens are hers;
 * the unconditional jump to Workers was refused at screen grain (0658). Workers
 * stays the landing for anyone who may open it; everyone else lands on the first
 * screen the HR menu itself lists for them, in the menu's order.
 */
async function hrLanding(): Promise<string> {
  if (await canViewHref("/hr/workers")) return "/hr/workers";
  for (const e of MODULE_GROUPS["/hr"].entries) {
    if (e.kind === "link") {
      // Not the Dashboard: the HR click must not open it (user 2026-11-30, above).
      if (e.href !== "/hr/dashboard" && e.status !== "unavailable" && (await canViewHref(e.href))) return e.href;
      continue;
    }
    if (e.hidden) continue;
    for (const c of e.children) {
      if (c.status === "todo" || c.status === "unavailable") continue;
      if (await canViewHref(c.href)) return c.href;
    }
  }
  // Nothing but the Dashboard reachable: the Dashboard.
  return "/hr/dashboard";
}
