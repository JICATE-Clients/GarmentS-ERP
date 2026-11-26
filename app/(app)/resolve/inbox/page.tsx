import { requireUser } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { InboxScreen } from "@/components/resolve/inbox/inbox-screen";
import { GIVE_OUT_DESCRIPTION, GiveOutJobs } from "@/components/resolve/work/give-out-jobs";
import { JobTypeSwitch, type JobType } from "@/components/resolve/work/job-type-switch";
import { ViewSwitch } from "@/components/resolve/work/view-switch";
import { canRh } from "@/lib/resolve/auth";
import { loadInbox } from "@/lib/resolve/inbox-service";
import { getTicketDetail } from "@/lib/resolve/service";

/**
 * RESOLVE INBOX — every ticket the operator works, in one list, whatever its
 * lane (Fix · IT · Buy · Concern). It replaced My Work and Requirements
 * (2026-10-26), whose URLs now land here.
 *
 * `requireUser`, not a permission gate: a complaint handler is named per
 * CATEGORY, not by a role, and RLS decides every row this list holds. A person
 * with nothing to work sees an empty Mine, which says so.
 *
 * `?t=<ticket id>` opens that ticket in the pane (the notification links can
 * use it); otherwise the first, most urgent row is opened.
 *
 * `?view=give` is GIVE OUT — the old Give Out Jobs row, merged in as a tab
 * (user 2026-11-26). Shown to exactly the people that page let in: work,
 * triage or analytics; the Repair side needs triage.
 */
export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string; view?: string; type?: string }>;
}) {
  const [user, sp, canWork, canTriage, canAnalytics] = await Promise.all([
    requireUser(),
    searchParams,
    canRh("work"),
    canRh("triage"),
    canRh("analytics"),
  ]);
  const canGive = canWork || canTriage || canAnalytics;
  const tab = sp.view === "give" && canGive ? "give" : "mine";
  const tabs = (
    <ViewSwitch
      label="My Jobs view"
      value={tab}
      options={[
        { value: "mine", label: "My jobs", href: "/resolve/inbox" },
        ...(canGive ? [{ value: "give" as const, label: "Give out", href: "/resolve/inbox?view=give" }] : []),
      ]}
    />
  );

  if (tab === "give") {
    const side: JobType = sp.type === "it" || !canTriage ? "it" : "repair";
    return (
      <div className="space-y-4">
        <PageHeader
          title="My Jobs"
          description={GIVE_OUT_DESCRIPTION[side === "repair" ? "repair" : "it"]}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {tabs}
              <JobTypeSwitch value={side} canRepair={canTriage} basePath="/resolve/inbox?view=give" />
            </div>
          }
        />
        <GiveOutJobs view={side} canWork={canWork} canTriage={canTriage} />
      </div>
    );
  }

  const lists = await loadInbox();
  const firstId = sp.t ?? (lists.mine[0] ?? lists.take[0] ?? lists.wait[0])?.id ?? null;
  const initial = firstId ? await getTicketDetail(firstId) : null;
  return (
    <div className="space-y-3">
      <PageHeader title="My Jobs" actions={tabs} />
      <InboxScreen mode="resolver" lists={lists} meId={user.id} initial={initial} />
    </div>
  );
}
