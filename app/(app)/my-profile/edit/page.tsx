import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/server";
import { getMyStaffRecord } from "@/lib/hr/my-profile";
import { getLocations } from "@/lib/hr/masters-service";
import { listDepartments } from "@/lib/masters/department-service";
import { listDivisions } from "@/lib/masters/division-service";
import { listEmployeeCategories } from "@/lib/masters/employee-category-service";
import { categoryFitsKind } from "@/lib/masters/employee-category-types";
import { listHostelCategories } from "@/lib/masters/hostel-category-service";
import { listBanks } from "@/lib/masters/bank-service";
import { listDesignations } from "@/lib/masters/designation-service";
import { isInactive } from "@/lib/masters/inactive";
import type { StaffRow } from "@/lib/hr/masters-service";
import PersonClient from "@/app/(app)/hr/_person/person-client";

export const metadata = { title: "Edit My Profile" };

/**
 * MY PROFILE ▸ EDIT — FOR EVERY LOGIN WITH A STAFF RECORD (user 2026-11-20: "all people
 * can see their profile … it should be editable anytime"), and only their PERSONAL
 * details (2026-11-20: "not all fixed data given by the management") — lib/hr/self-profile.ts.
 *
 * `/hr/staff/<id>` served this only to a login with NO HR role (`myStaffId`), so a HOD or
 * a supervisor saw a read-only profile. This route needs only a session: the record is
 * resolved on the server from the login (`lib/hr/my-profile.ts`) and nothing in the URL
 * chooses it — `?open=` merely opens the editor at once, and is ignored unless it names
 * the caller's own row. The save is `updateMyProfile`, which resolves the same record and
 * writes only the personal columns, whatever the browser sends.
 *
 * Option lists are read with the caller's own access; one they cannot read is empty, and
 * the record's own unit / designation are added back from its join so they do not blank.
 */
export default async function EditMyProfilePage() {
  await requireUser();
  const mine = await getMyStaffRecord();
  if (!mine) redirect("/my-profile");

  const safe = async <T,>(p: Promise<T[]>): Promise<T[]> => p.catch(() => [] as T[]);
  const [locations, departments, divisions, categories, hostelCategories, banks, designations] = await Promise.all([
    safe(getLocations()),
    safe(listDepartments()),
    safe(listDivisions()),
    safe(listEmployeeCategories()),
    safe(listHostelCategories()),
    safe(listBanks()),
    safe(listDesignations()),
  ]);
  const opt = <T extends { id: string }>(rows: T[], label: (r: T) => string | null) =>
    rows.map((r) => ({ id: r.id, name: label(r) ?? "—", inactive: isInactive(r as never) }));

  // Flattened as `listStaff` does, so the row has the shape a StaffRow has.
  const r = mine.row as Record<string, unknown> & { id: string };
  const loc = r.locations as { name: string | null } | null;
  const desig = r.designations as { name: string | null } | null;
  const own: Record<string, unknown> & { id: string } = { ...r, location_name: loc?.name ?? null, designation_name: desig?.name ?? null };

  const locs = [...locations];
  if (typeof own.location_id === "string" && loc?.name && !locs.some((l) => l.id === own.location_id)) {
    locs.push({ id: own.location_id, code: "", name: loc.name } as (typeof locs)[number]);
  }
  const desigOpts = opt(designations, (d) => d.name);
  if (typeof own.designation_id === "string" && desig?.name && !desigOpts.some((d) => d.id === own.designation_id)) {
    desigOpts.push({ id: own.designation_id, name: desig.name, inactive: false });
  }

  return (
    <PersonClient
      kind="staff"
      rows={[]}
      selfRow={own as unknown as StaffRow}
      selfReturnHref="/my-profile"
      locations={locs}
      departments={opt(departments, (d) => d.name ?? d.short_name)}
      divisions={opt(divisions, (d) => d.division_name)}
      categories={opt(categories, (c) => c.name).map((o, i) => ({
        ...o,
        inactive: o.inactive || !categoryFitsKind(categories[i].for_type, "staff"),
      }))}
      hostelCategories={opt(hostelCategories, (h) => h.name)}
      banks={opt(banks, (b) => b.name)}
      designations={desigOpts}
    />
  );
}
