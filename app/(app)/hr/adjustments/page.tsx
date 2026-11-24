import { requirePermission, can } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { listAdjustments, getEmployees } from "@/lib/hr/extras-service";
import { AdjustmentsClient } from "./adjustments-client";
import { listAllowances } from "@/lib/masters/allowance-service";
import { listDeductions } from "@/lib/masters/deduction-service";
import { isInactive } from "@/lib/masters/inactive";

export default async function AdjustmentsPage() {
  await requirePermission("hr_payroll", "view");
  const [rows, employees, canCreate, canEdit, canDelete, allowances, deductions] = await Promise.all([
    listAdjustments(),
    getEmployees(),
    can("hr_payroll", "create"),
    can("hr_payroll", "edit"),
    can("hr_payroll", "delete"),
    listAllowances(),
    listDeductions(),
  ]);
  // The type is picked from the masters on HR ▸ Pay ▸ Pay Setup (0936); a switched-off type is not offered.
  const types = {
    allowance: allowances.filter((a) => !isInactive(a)).map((a) => ({ id: a.id, name: a.name })),
    deduction: deductions.filter((d) => !isInactive(d)).map((d) => ({ id: d.id, name: d.name })),
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Allowances & Deductions" description="Recurring or one-off pay allowances and deductions per employee." />
      <AdjustmentsClient rows={rows} employees={employees} canCreate={canCreate} canEdit={canEdit} canDelete={canDelete} types={types} />
    </div>
  );
}
