import { requirePermission } from "@/lib/auth/server";
import { listPeopleCompleteness } from "@/lib/hr/completeness-service";
import { listDepartments } from "@/lib/masters/department-service";
import { listHrBanks } from "@/lib/hr/hr-bank-actions";
import CompletenessClient from "../_completeness/completeness-client";
import { listAllowances } from "@/lib/masters/allowance-service";
import { listAdjustments } from "@/lib/hr/extras-service";
import { isInactive } from "@/lib/masters/inactive";

/**
 * Salary Registry — the COUNT of who still owes one, not a second editor.
 *
 * Requested straight into the HR sidebar (client 2026-09-11: "salary registry
 * and bank details comes as fields in here also, so that they can see how many
 * is pending to fill in the details"). The fields themselves stay on the
 * person's record, which is where every rule about them lives.
 *
 * The department and bank NAMES are resolved here rather than embedded in the
 * query — `workers` has two FKs to `departments` since 0553, so a PostgREST
 * embed on it is ambiguous. `completeness-service.ts` carries the reasoning.
 */
export default async function SalaryRegistryPage() {
  await requirePermission("hr_payroll", "view");

  const [rows, departments, banks, allowances, adjustments] = await Promise.all([
    listPeopleCompleteness(),
    listDepartments(),
    listHrBanks(), // HR's own bank names (0940), not the company banks master
    listAllowances(),
    listAdjustments(),
  ]);

  // The Allowances tab (user 2026-11-26): its dropdown is Pay Setup's Allowance Types, and
  // each person's lines are their recurring, active allowance rows (saveSalaryAllowances).
  const personAllowances: Record<string, { allowance_id: string; amount: number; rate_basis: "day" | "month" }[]> = {};
  for (const a of adjustments) {
    if (a.kind !== "allowance" || !a.recurring || a.status !== "active" || !a.allowance_id) continue;
    (personAllowances[`${a.employee_type}:${a.employee_id}`] ??= []).push({
      allowance_id: a.allowance_id,
      amount: Number(a.amount),
      rate_basis: a.rate_basis === "day" ? "day" : "month",
    });
  }
  const allowanceTypes = allowances.map((a) => ({ id: a.id, name: a.name, inactive: isInactive(a) }));

  const named = <T extends { id: string }>(
    list: T[],
    label: (r: T) => string | null,
  ) => list.map((r) => ({ id: r.id, name: label(r) ?? "—" }));

  return (
    <CompletenessClient
      kind="salary"
      rows={rows}
      departments={named(departments, (d) => d.name ?? d.short_name)}
      banks={banks}
      allowanceTypes={allowanceTypes}
      personAllowances={personAllowances}
    />
  );
}
