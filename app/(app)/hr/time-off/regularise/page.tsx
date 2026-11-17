import { Suspense } from "react";
import { requirePermission } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { RequestsScreen } from "@/components/hr/timeoff/requests-screen";
import { listLeaveTypes, listRequests, listTimeoffPeople, ownRows, timeoffViewer } from "@/lib/hr/timeoff-service";

export const metadata = { title: "Regularise Requests" };

/**
 * REGULARISE (0852, user 2026-11-17) — a day already worked where the punch
 * was late, early or missing and nothing was applied. Attendance shows such a
 * day PENDING; an approved regularise (HOD → HR) makes it present. Every HR
 * login may open it (OPEN_VIEW_SCREENS), as everyone can have a pending day;
 * the database lets a person apply only for themself unless they are HR.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  await requirePermission("hr_payroll", "view");
  const { date } = await searchParams;
  const viewer = await timeoffViewer();
  const [rows, types, people] = await Promise.all([listRequests(["regularisation"]), listLeaveTypes(), listTimeoffPeople(viewer)]);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Regularise Requests"
        description="Explain a late punch-in, an early punch-out or a missing punch. Approved by your HOD and HR, the day counts as present."
      />
      {/* useOpenIntent / useCreateIntent read the URL, so the screen sits in Suspense. */}
      <Suspense>
        <RequestsScreen
          mode="regularise"
          rows={ownRows(rows, viewer)}
          types={types}
          people={people}
          selfOnly={!!viewer.myStaffId}
          me={viewer.meKey}
          canRevoke={viewer.canEdit}
          initialDate={date ?? null}
        />
      </Suspense>
    </div>
  );
}
