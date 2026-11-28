import { can, requirePermission } from "@/lib/auth/server";
import { listAdjustments, listCompEvents } from "@/lib/hr/extras-service";
import { listPeopleCompleteness } from "@/lib/hr/completeness-service";
import { listDepartments } from "@/lib/masters/department-service";
import { listAllowances } from "@/lib/masters/allowance-service";
import { isInactive } from "@/lib/masters/inactive";
import { AmendmentsClient } from "./amendments-client";
import type { BulkLine, BulkPerson } from "./allowance-bulk";

/**
 * PAY ▸ AMENDMENTS (user 2026-11-28). Allowance types are made in Pay Setup and picked per person
 * in Salary Registry — but giving TEA ALLOWANCE to everyone one record at a time is not workable,
 * so this is where an allowance is set in BULK: every staff member and worker, one at a time, all
 * at once, or department-wise ("literally this is the use case of it"). It writes the same
 * recurring allowance lines Salary Registry reads. The Increment Register beside it is read-only.
 *
 * No Back link and no band above the tabs ("remove the back buttons … bring the screen up").
 */
export default async function AmendmentsPage() {
  await requirePermission("hr_payroll", "view");
  const [people, departments, allowances, adjustments, compEvents, canEdit] =
    await Promise.all([
      listPeopleCompleteness(),
      listDepartments(),
      listAllowances(),
      listAdjustments(),
      listCompEvents(),
      can("hr_payroll", "edit"),
    ]);

  const deptName = new Map(
    departments.map((d) => [d.id, d.name ?? d.short_name ?? null]),
  );
  const bulkPeople: BulkPerson[] = people
    .filter((p) => p.isActive)
    .map((p) => ({
      kind: p.kind,
      id: p.id,
      code: p.code,
      name: p.name,
      department: p.departmentId
        ? (deptName.get(p.departmentId) ?? null)
        : null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // Each allowance's active, recurring line per person — what Salary Registry shows them.
  const current: Record<string, Record<string, BulkLine>> = {};
  for (const a of adjustments) {
    if (
      a.kind !== "allowance" ||
      !a.recurring ||
      a.status !== "active" ||
      !a.allowance_id
    )
      continue;
    (current[a.allowance_id] ??= {})[`${a.employee_type}:${a.employee_id}`] = {
      amount: Number(a.amount),
      basis: a.rate_basis === "day" ? "day" : "month",
    };
  }

  return (
    <div className="space-y-3">
      <AmendmentsClient
        people={bulkPeople}
        allowanceTypes={allowances
          .filter((a) => a.allowance_type === "Allowance" && !isInactive(a))
          .map((a) => ({ id: a.id, name: a.name }))}
        current={current}
        canEdit={canEdit}
        increments={compEvents.filter((c) => c.kind === "increment")}
      />
    </div>
  );
}
