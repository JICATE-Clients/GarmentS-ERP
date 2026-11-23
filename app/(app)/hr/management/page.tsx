import { requirePermission, can } from "@/lib/auth/server";
import { listStaff, listStaffCodes, getLocations } from "@/lib/hr/masters-service";
import { listDepartments } from "@/lib/masters/department-service";
import { listDivisions } from "@/lib/masters/division-service";
import { listEmployeeCategories } from "@/lib/masters/employee-category-service";
import { categoryFitsKind } from "@/lib/masters/employee-category-types";
import { listHostelCategories } from "@/lib/masters/hostel-category-service";
import { listBanks } from "@/lib/masters/bank-service";
import { listDesignations } from "@/lib/masters/designation-service";
import { listConfigLookups } from "@/lib/masters/extras-service";
import { isInactive } from "@/lib/masters/inactive";
import { isManagement } from "@/lib/hr/types";
import PersonClient from "../_person/person-client";
import { redirect } from "next/navigation";
import { myStaffId } from "@/lib/hr/own-profile";
import { listDepartmentHeads } from "@/lib/hr/timeoff-service";

/**
 * PEOPLE ▸ MANAGEMENT (user 2026-11-21: "can we make a separate field for them, in people").
 * The owners and directors: staff records whose Employment Type is Management, listed apart
 * from Staff. Same record, same editor — which gives them the short form (Identity,
 * Engagement, Address, no photo) and New starts as Management. They are left out of
 * Attendance, payroll and the HR headcounts (lib/hr/types.ts `isManagement`).
 */
export const metadata = { title: "Management Staff" };

export default async function ManagementPage() {
  const viewer = await requirePermission("hr_payroll", "view");
  // SUPER ADMINS ONLY (user 2026-11-23: "only for high people") — the sidebar hides the
  // row; this stops a typed or bookmarked URL.
  if (!viewer.isSuperAdmin) redirect("/hr");

  /* "MY PROFILE" (user 2026-10-01): a regular staff member — HR access but no
     HR role (lib/auth/self-service.ts) — never sees the list. Their own record
     lives at /hr/staff/<id>, which is where the sidebar's "My Profile" points. */
  const mine = await myStaffId();
  if (mine) redirect(`/hr/staff/${mine}`);

  const [
    staff,
    takenCodes,
    locations,
    departments,
    divisions,
    categories,
    hostelCategories,
    banks,
    designations,
    lookups,
    canCreate,
    canExport,
    canDelete,
    heads,
  ] = await Promise.all([
    listStaff(),
    listStaffCodes(),
    getLocations(),
    listDepartments(),
    listDivisions(),
    listEmployeeCategories(),
    listHostelCategories(),
    listBanks(),
    listDesignations(),
    listConfigLookups(),
    can("hr_payroll", "create"),
    can("hr_payroll", "export"),
    can("hr_payroll", "delete"),
    listDepartmentHeads(),
  ]);

  /**
   * THE OPTION LISTS CARRY `inactive`, THEY ARE NOT FILTERED HERE.
   *
   * AGENTS.md ▸ "Disabled rows": a switched-off master row must not be
   * offered — but the one a record ALREADY HOLDS has to survive, greyed and
   * tagged, or a filled field shows as empty and the next save blanks the FK.
   * Filtering in this query would satisfy the first half and silently break the
   * second, so the flag travels and the control decides.
   *
   * `isInactive()` reads all three spellings the schema uses (`inactive`,
   * `blocked`, `is_active`); never test one by hand.
   */
  const opt = <T extends { id: string }>(
    rows: T[],
    label: (r: T) => string | null,
  ) =>
    rows.map((r) => ({
      id: r.id,
      name: label(r) ?? "—",
      inactive: isInactive(r as never),
    }));

  /**
   * NO WRAPPER AND NO `PageHeader` HERE. `PersonClient` page-mounts its editor
   * (`mount="page"`), which needs `h-full` to resolve against
   * `<main className="flex-1 overflow-y-auto">` in app/(app)/layout.tsx — a
   * `space-y-4` div between the two breaks that chain and strands the footer.
   * The list branch draws the header itself; the edit branch replaces it with
   * an identity band. Same shape as `/orders/garment-orders`.
   */
  return (
    <PersonClient
      kind="staff"
      management
      rows={staff.filter((r) => isManagement(r))}
      takenCodes={takenCodes}
      locations={locations}
      departments={opt(departments, (d) => d.name ?? d.short_name)}
      divisions={opt(divisions, (d) => d.division_name)}
      categories={opt(categories, (c) => c.name).map((o, i) => ({
        ...o,
        inactive: o.inactive || !categoryFitsKind(categories[i].for_type, "staff"),
      }))}
      hostelCategories={opt(hostelCategories, (h) => h.name)}
      banks={opt(banks, (b) => b.name)}
      designations={opt(designations, (d) => d.name)}
      shiftCategories={opt(
        // `config_lookups` is one table of many kinds; the shift rows are the
        // ones `work_timing_lines` also points at, so an assignment names the
        // same shift a Work Timing does.
        lookups.filter((l) => l.kind === "shift_category"),
        (l) => l.name,
      )}
      canCreate={canCreate}
      canExport={canExport}
      canDelete={canDelete}
      deptHeads={Object.fromEntries(heads.filter((h) => h.hod_staff_id).map((h) => [h.department_id, h.hod_staff_id as string]))}
    />
  );
}
