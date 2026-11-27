import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { ANALYTICS_WEEKS, AnalyticsView, type AnalyticsPeriod } from "@/components/resolve/analytics/analytics-view";
import { DeskDashboard } from "@/components/resolve/desk/desk-dashboard";
import { WorkloadTables } from "@/components/resolve/work/workload-tables";
import { DeskPerformanceScreen } from "@/components/resolve/desk/desk-performance-screen";
import { JobTypeSwitch } from "@/components/resolve/work/job-type-switch";
import { ViewSwitch } from "@/components/resolve/work/view-switch";
import { pickJobType } from "@/lib/resolve/job-type";
import { addDays, isCalendarDate, startOfMonth, startOfWeek, today } from "@/lib/calendar";
import { fmtDate } from "@/lib/format";
import { canRh } from "@/lib/resolve/auth";
import { getAnalytics, getWorkload } from "@/lib/resolve/service";
import { getDeskDashboard, getDeskPerformance } from "@/lib/resolve/desk-service";

type Search = { view?: string; period?: string; type?: string; from?: string; to?: string };

const isPeriod = (v: string | undefined): v is AnalyticsPeriod => !!v && v in ANALYTICS_WEEKS;

/** `YYYY-MM-DD` off the query string, or the fallback — fed to the query,
 *  never formatted (AGENTS "Dates"). */
function day(raw: string | undefined, fallback: string): string {
  return raw && isCalendarDate(raw) ? raw : fallback;
}

// REPORTS (user 2026-11-26): the Summary and People rows are one row with two
// tabs (`?view=people`; `/resolve/workload` redirects here). Each tab keeps its
// Repair / IT switch (user 2026-11-25) and each side keeps its own access:
//   Summary — Repair needs analytics; IT opens for work, triage or analytics
//             (`rh_sd_dashboard` scopes to the current unit itself).
//   People  — Repair opens for work, triage or analytics (`rh_workload()`
//             scopes the rows itself); IT scores are analytics
//             (`rh_sd_performance` refuses anyone else).
export default async function ResolveReportsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [sp, canWork, canTriage, canAnalytics] = await Promise.all([
    searchParams,
    canRh("work"),
    canRh("triage"),
    canRh("analytics"),
  ]);
  const anyRh = canWork || canTriage || canAnalytics;
  if (!anyRh) redirect("/resolve");

  const tab = sp.view === "people" ? "people" : "summary";
  const tabs = (
    <ViewSwitch
      label="Report"
      value={tab}
      options={[
        { value: "summary", label: "Summary", href: "/resolve/analytics" },
        { value: "people", label: "People", href: "/resolve/analytics?view=people" },
      ]}
    />
  );

  if (tab === "people") {
    const canRepair = anyRh;
    const canIt = canAnalytics;
    const view = pickJobType(sp.type, canRepair, canIt);
    const header = (
      <PageHeader
        title="Reports"
        description={
          view === "repair"
            ? "Open, in-progress, blocked and late jobs per team — tap a team to see its people"
            : "How fast each IT person replies and fixes, and their stars — jobs finished in these dates"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {tabs}
            <JobTypeSwitch value={view} canRepair={canRepair} canIt={canIt} basePath="/resolve/analytics?view=people" />
          </div>
        }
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

  const canRepair = canAnalytics;
  const canIt = anyRh;
  const view = pickJobType(sp.type, canRepair, canIt);
  const header = (
    <PageHeader
      title="Reports"
      description={
        view === "repair"
          ? "This unit's broken reports — how many, how fast, and what keeps breaking"
          : "Live IT desk counts, who is carrying what, and what has escalated"
      }
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {tabs}
          <JobTypeSwitch value={view} canRepair={canRepair} canIt={canIt} basePath="/resolve/analytics" />
        </div>
      }
    />
  );

  if (view === "it") {
    const data = await getDeskDashboard();
    return (
      <div className="space-y-4">
        {header}
        <DeskDashboard data={data} />
      </div>
    );
  }

  // 12 weeks stays the default — what the page always showed.
  const period: AnalyticsPeriod = isPeriod(sp.period) ? sp.period : "12w";
  const weeks = ANALYTICS_WEEKS[period];
  const data = await getAnalytics(weeks);
  // `rh_analytics` starts at the Monday `weeks − 1` weeks back (unit time);
  // said on screen so "This week" on a Monday is not mistaken for seven days.
  const since = fmtDate(addDays(startOfWeek(today()), -7 * (weeks - 1)));
  return (
    <div className="space-y-4">
      {header}
      <AnalyticsView data={data} period={period} since={since} />
    </div>
  );
}
