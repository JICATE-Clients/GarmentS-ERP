import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { TriageScreen } from "@/components/resolve/work/triage-screen";
import { DeskQueueScreen } from "@/components/resolve/desk/desk-queue-screen";
import { JobTypeSwitch, type JobType } from "@/components/resolve/work/job-type-switch";
import { requestNow } from "@/components/resolve/work/queue-clock";
import { canRh } from "@/lib/resolve/auth";
import { getTriageQueue, listPeople } from "@/lib/resolve/service";
import { getShiftSummary, listDeskQueue } from "@/lib/resolve/desk-service";
import { DESK_QUEUE_TABS, type DeskQueueRow, type DeskQueueTab } from "@/lib/resolve/desk-types";

// GIVE OUT JOBS (user 2026-11-25): "Sort New Jobs" (repair) and "Give Out IT
// Jobs" (the old /resolve/desk, which now redirects here with ?type=it) are one
// sidebar row with a Repair / IT switch. Each side keeps its own screen and its
// own access: Repair needs triage; IT opens for work, triage or analytics, and
// only triage assigns (`rh_sd_queue` scopes the rows itself).
export default async function GiveOutJobsPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const [{ type }, canWork, canTriage, canAnalytics] = await Promise.all([
    searchParams,
    canRh("work"),
    canRh("triage"),
    canRh("analytics"),
  ]);
  const canIt = canWork || canTriage || canAnalytics;
  if (!canIt) redirect("/resolve");

  const view: JobType = type === "it" || !canTriage ? "it" : "repair";
  const header = (
    <PageHeader
      title="Give Out Jobs"
      description={
        view === "repair"
          ? "New repair jobs — most urgent first, tap a score to see why"
          : "IT requests — urgent overrides first, then priority, then first come first served"
      }
      actions={<JobTypeSwitch value={view} canRepair={canTriage} />}
    />
  );

  if (view === "repair") {
    const [decide, open, all, people] = await Promise.all([
      getTriageQueue("decide"),
      getTriageQueue("open"),
      getTriageQueue("all"),
      listPeople(),
    ]);
    return (
      <div className="space-y-4">
        {header}
        <TriageScreen lists={{ decide, open, all }} people={people} nowMs={requestNow()} />
      </div>
    );
  }

  const [tabs, shift, people] = await Promise.all([
    Promise.all(DESK_QUEUE_TABS.map((t) => listDeskQueue(t))),
    canWork ? getShiftSummary() : Promise.resolve(null),
    canTriage ? listPeople() : Promise.resolve([]),
  ]);
  const lists = Object.fromEntries(DESK_QUEUE_TABS.map((t, i) => [t, tabs[i]])) as Record<DeskQueueTab, DeskQueueRow[]>;
  return (
    <div className="space-y-4">
      {header}
      <DeskQueueScreen lists={lists} shift={shift} people={people} canAssign={canTriage} nowMs={requestNow()} />
    </div>
  );
}
