import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth/server";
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
  redirect("/hr/workers");
}
