import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { ANALYTICS_WEEKS, AnalyticsView, type AnalyticsPeriod } from "@/components/resolve/analytics/analytics-view";
import { DeskDashboard } from "@/components/resolve/desk/desk-dashboard";
import { JobTypeSwitch } from "@/components/resolve/work/job-type-switch";
import { pickJobType } from "@/lib/resolve/job-type";
import { addDays, startOfWeek, today } from "@/lib/calendar";
import { fmtDate } from "@/lib/format";
import { canRh } from "@/lib/resolve/auth";
import { getAnalytics } from "@/lib/resolve/service";
import { getDeskDashboard } from "@/lib/resolve/desk-service";

type Search = { period?: string; type?: string };

const isPeriod = (v: string | undefined): v is AnalyticsPeriod => !!v && v in ANALYTICS_WEEKS;

// SUMMARY (user 2026-11-25): Problem Summary (repair) and IT Summary (the old
// /resolve/desk/dashboard, which now redirects here with ?type=it) are one
// sidebar row with a Repair / IT switch. Each side keeps its own access:
// Repair needs analytics; IT opens for work, triage or analytics
// (`rh_sd_dashboard` scopes to the current unit itself).
export default async function ResolveSummaryPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [sp, canWork, canTriage, canAnalytics] = await Promise.all([
    searchParams,
    canRh("work"),
    canRh("triage"),
    canRh("analytics"),
  ]);
  const canRepair = canAnalytics;
  const canIt = canWork || canTriage || canAnalytics;
  if (!canRepair && !canIt) redirect("/resolve");

  const view = pickJobType(sp.type, canRepair, canIt);
  const header = (
    <PageHeader
      title="Summary"
      description={
        view === "repair"
          ? "This unit's broken reports — how many, how fast, and what keeps breaking"
          : "Live IT desk counts, who is carrying what, and what has escalated"
      }
      actions={<JobTypeSwitch value={view} canRepair={canRepair} canIt={canIt} basePath="/resolve/analytics" />}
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
