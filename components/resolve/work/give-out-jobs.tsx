import { TriageScreen } from "@/components/resolve/work/triage-screen";
import { DeskQueueScreen } from "@/components/resolve/desk/desk-queue-screen";
import { requestNow } from "@/components/resolve/work/queue-clock";
import type { JobType } from "@/lib/resolve/job-type";
import { getTriageQueue, listPeople } from "@/lib/resolve/service";
import { getShiftSummary, listDeskQueue } from "@/lib/resolve/desk-service";
import { DESK_QUEUE_TABS, type DeskQueueRow, type DeskQueueTab } from "@/lib/resolve/desk-types";

/**
 * GIVE OUT — the body of the old Give Out Jobs page, now My Jobs' "Give out"
 * tab (user 2026-11-26). Access is unchanged and decided by the caller: Repair
 * needs triage; IT opens for work, triage or analytics, and only triage
 * assigns (`rh_sd_queue` scopes the rows itself).
 */
export async function GiveOutJobs({
  view,
  canWork,
  canTriage,
}: {
  view: JobType;
  canWork: boolean;
  canTriage: boolean;
}) {
  if (view === "repair") {
    const [decide, open, all, people] = await Promise.all([
      getTriageQueue("decide"),
      getTriageQueue("open"),
      getTriageQueue("all"),
      listPeople(),
    ]);
    return <TriageScreen lists={{ decide, open, all }} people={people} nowMs={requestNow()} />;
  }

  const [tabs, shift, people] = await Promise.all([
    Promise.all(DESK_QUEUE_TABS.map((t) => listDeskQueue(t))),
    canWork ? getShiftSummary() : Promise.resolve(null),
    canTriage ? listPeople() : Promise.resolve([]),
  ]);
  const lists = Object.fromEntries(DESK_QUEUE_TABS.map((t, i) => [t, tabs[i]])) as Record<DeskQueueTab, DeskQueueRow[]>;
  return <DeskQueueScreen lists={lists} shift={shift} people={people} canAssign={canTriage} nowMs={requestNow()} />;
}

/** One line under the title for each side, as the old page said it. */
export const GIVE_OUT_DESCRIPTION: Record<"repair" | "it", string> = {
  repair: "New repair jobs — most urgent first, tap a score to see why",
  it: "IT requests — urgent overrides first, then priority, then first come first served",
};
