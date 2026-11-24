import { Suspense } from "react";
import { requirePermission } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { AdvanceRequestsScreen } from "@/components/hr/advances/advance-requests-screen";
import { listAdvanceRequests, listAdvanceTypes } from "@/lib/hr/advance-request-service";
import { listTimeoffPeople, ownRows, timeoffViewer } from "@/lib/hr/timeoff-service";

export const metadata = { title: "Advance Requests" };

export default async function Page() {
  await requirePermission("hr_payroll", "view");
  const viewer = await timeoffViewer();
  const [all, types, people] = await Promise.all([
    // Before 0936 is applied the new columns do not exist; show an empty list, not a crash.
    listAdvanceRequests().catch(() => []),
    listAdvanceTypes().catch(() => []),
    listTimeoffPeople(viewer),
  ]);
  const rows = ownRows(all, viewer);
  return (
    <div className="space-y-4">
      <PageHeader
        title="Advance Requests"
        description="Ask for a salary advance. It goes to the department HOD, then the HR Manager and ED if needed; once approved it is cut from salary month by month."
      />
      <Suspense>
        <AdvanceRequestsScreen rows={rows} types={types} people={people} selfOnly={!!viewer.myStaffId} me={viewer.meKey} />
      </Suspense>
    </div>
  );
}
