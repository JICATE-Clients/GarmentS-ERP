import "server-only";
import { createAdminClient } from "@/lib/supabase/server";
import { getAppUser } from "@/lib/auth/server";

/**
 * WHOSE ATTENDANCE THE VIEWER SEES (user 2026-11-17: "their dept employees
 * only should show for the HOD; only admin, super admin, HR and ED have all
 * access to the HR module").
 *
 *   all          — Super Admin; the Super Admin / HR / ALL roles; the HR and
 *                  ED people of Time Off's approval settings (by staff or by
 *                  designation, 0842 / 0846 / 0847); and anyone an admin
 *                  granted the screen who heads no department.
 *   departments  — a HOD (hr_department_heads): only the departments they head.
 *
 * Read with the privileged client: a HOD is a self-service login, often with
 * no unit, so RLS would show them nobody — the scope here is what limits them.
 */
export type AttendanceScope = { all: true } | { all: false; departments: string[] };

const FULL_ROLES = new Set(["SUPER ADMIN", "HR", "ALL", "ADMIN", "ADMINISTRATOR"]);

export async function attendanceScope(): Promise<AttendanceScope> {
  const me = await getAppUser();
  if (!me) return { all: false, departments: [] };
  if (me.isSuperAdmin || (me.roleNames ?? []).some((r) => FULL_ROLES.has(r.trim().toUpperCase()))) return { all: true };
  const staffId = me.myStaffId ?? null;
  if (!staffId) return { all: true }; // an HR-role login has no self-service record
  const a = createAdminClient();
  const [settings, staff, heads] = await Promise.all([
    a.from("hr_approval_settings").select("hr_staff_ids, ed_staff_ids, hr_designation_ids, ed_designation_ids").maybeSingle(),
    a.from("staff").select("designation_id").eq("id", staffId).maybeSingle(),
    a.from("hr_department_heads").select("department_id").eq("staff_id", staffId),
  ]);
  const s = (settings.data ?? {}) as Record<string, string[] | null>;
  const desig = (staff.data as { designation_id: string | null } | null)?.designation_id ?? null;
  const hrOrEd =
    [...(s.hr_staff_ids ?? []), ...(s.ed_staff_ids ?? [])].includes(staffId) ||
    (!!desig && [...(s.hr_designation_ids ?? []), ...(s.ed_designation_ids ?? [])].includes(desig));
  if (hrOrEd) return { all: true };
  const departments = ((heads.data ?? []) as { department_id: string }[]).map((h) => h.department_id);
  return departments.length ? { all: false, departments } : { all: true };
}
