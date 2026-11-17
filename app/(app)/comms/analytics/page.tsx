import { requirePermission } from "@/lib/auth/server";
import { getWorkspace, WorkspaceDenied } from "@/lib/comms/workspace-service";
import { getPulseAnalytics } from "@/lib/comms/analytics-service";
import { parseRange } from "@/lib/comms/analytics";
import { isAdminRole } from "@/lib/comms/workspace";
import { CommsNotInstalled } from "@/components/comms/comms-not-installed";
import { PulseAnalyticsView } from "@/components/comms/pulse-analytics";

/**
 * Pulse ▸ Analytics (0857, user 2026-11-17, artifact "Pulse Analytics" v2).
 * Workspace owners and admins only — the link shows for them alone, and the
 * database refuses anyone else. The range and department live in the URL
 * (`?days=7|30|90&dept=Name`), so a view can be bookmarked or shared.
 */
export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<{ days?: string; dept?: string }> }) {
  const [, sp, workspace] = await Promise.all([requirePermission("communication", "view"), searchParams, getWorkspace()]);
  if (!workspace) return <CommsNotInstalled migrations={["supabase/migrations/0750_comms_workspace.sql"]} />;
  if (!isAdminRole(workspace.my_role)) return <OnlyAdmins />;
  const days = parseRange(sp.days);
  const dept = sp.dept?.trim().slice(0, 120) || null;
  let data;
  try {
    data = await getPulseAnalytics(days, dept);
  } catch (e) {
    if (e instanceof WorkspaceDenied) return <OnlyAdmins />;
    throw e;
  }
  if (!data) return <CommsNotInstalled migrations={["supabase/migrations/0857_comm_analytics.sql"]} />;
  return <PulseAnalyticsView key={`${days}:${dept ?? ""}`} data={data} />;
}

function OnlyAdmins() {
  return (
    <div className="mx-auto max-w-xl space-y-2 p-6" role="alert">
      <h1 className="text-lg font-semibold text-heading">Pulse Analytics</h1>
      <p className="rounded-md border border-border bg-surface-muted p-4 text-sm text-muted-foreground">
        Only workspace owners and admins can open Analytics. Ask one of them if you need these numbers.
      </p>
    </div>
  );
}
