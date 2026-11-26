import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { WorkloadTables } from "@/components/resolve/work/workload-tables";
import { DeskPerformanceScreen } from "@/components/resolve/desk/desk-performance-screen";
import { JobTypeSwitch } from "@/components/resolve/work/job-type-switch";
import { pickJobType } from "@/lib/resolve/job-type";
import { isCalendarDate, startOfMonth, startOfWeek, today } from "@/lib/calendar";
import { canRh } from "@/lib/resolve/auth";
import { getWorkload } from "@/lib/resolve/service";
import { getDeskPerformance } from "@/lib/resolve/desk-service";

type Search = { type?: string; from?: string; to?: string };

/** `YYYY-MM-DD` off the query string, or the fallback — fed to the query,
 *  never formatted (AGENTS "Dates"). */
function day(raw: string | undefined, fallback: string): string {
  return raw && isCalendarDate(raw) ? raw : fallback;
}

// PEOPLE (user 2026-11-25): Work per Person (repair) and IT Staff Scores (the
// old /resolve/desk/performance, which now redirects here with ?type=it) are
// one sidebar row with a Repair / IT switch. Each side keeps its own access:
// Repair opens for work, triage or analytics (`rh_workload()` scopes the rows
// itself); IT scores are analytics (`rh_sd_performance` refuses anyone else).
export default async function ResolvePeoplePage({ searchParams }: { searchParams: Promise<Search> }) {
  const [sp, canWork, canTriage, canAnalytics] = await Promise.all([
    searchParams,
    canRh("work"),
    canRh("triage"),
    canRh("analytics"),
  ]);
  const canRepair = canWork || canTriage || canAnalytics;
  const canIt = canAnalytics;
  if (!canRepair && !canIt) redirect("/resolve");

  const view = pickJobType(sp.type, canRepair, canIt);
  const header = (
    <PageHeader
      title="People"
      description={
        view === "repair"
          ? "Open, in-progress, blocked and late jobs per team — tap a team to see its people"
          : "How fast each IT person replies and fixes, and their stars — jobs finished in these dates"
      }
      actions={<JobTypeSwitch value={view} canRepair={canRepair} canIt={canIt} basePath="/resolve/workload" />}
    />
  );

  if (view === "repair") {
    const rows = await getWorkload();
    return (
      <div className="space-y-4">
        {header}
        <WorkloadTables rows={rows} />
      </div>
    );
  }

  // Business-local today (lib/calendar), so "this month" is never a UTC day behind.
  const t = today();
  let from = day(sp.from, startOfMonth(t));
  let to = day(sp.to, t);
  if (from > to) [from, to] = [to, from];
  const rows = await getDeskPerformance(from, to);
  // The chips' ranges, from the same server-side today — a phone whose clock
  // is off must not shift "This week".
  const presets = { week: { from: startOfWeek(t), to: t }, month: { from: startOfMonth(t), to: t } };
  return (
    <div className="space-y-4">
      {header}
      <DeskPerformanceScreen key={`${from}|${to}`} from={from} to={to} rows={rows} presets={presets} />
    </div>
  );
}
