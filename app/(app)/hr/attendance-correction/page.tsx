import { can, requirePermission } from "@/lib/auth/server";
import { today } from "@/lib/calendar";
import { getAttendanceSheet } from "@/lib/hr/attendance-correction-service";
import { ATTENDANCE_START, type PersonKind } from "@/lib/hr/attendance-correction-types";
import { AttendanceCorrectionClient } from "./attendance-correction-client";

interface Props {
  searchParams: Promise<{ month?: string; kind?: string; dept?: string; q?: string }>;
}

/**
 * Attendance Correction (Time & Attendance) — the month's final attendance,
 * one row per person, Staff and Workers apart (user 2026-11-16). The server
 * reads the MONTH and the side; department, category and search narrow in the
 * browser, as on the Daily Movement Register.
 */
export default async function AttendanceCorrectionPage({ searchParams }: Props) {
  await requirePermission("hr_payroll", "view");
  const sp = await searchParams;
  const thisMonth = today().slice(0, 7);
  const firstMonth = ATTENDANCE_START.slice(0, 7);
  const month =
    sp.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.month) && sp.month <= thisMonth && sp.month >= firstMonth
      ? sp.month
      : thisMonth;
  const kind: PersonKind = sp.kind === "worker" ? "worker" : "staff";

  const [sheet, canEdit] = await Promise.all([getAttendanceSheet(month, kind), can("hr_payroll", "edit")]);

  return (
    <AttendanceCorrectionClient
      key={`${month}|${kind}`}
      sheet={sheet}
      thisMonth={thisMonth}
      canEdit={canEdit}
      initial={{ dept: sp.dept ?? "", q: sp.q ?? "" }}
    />
  );
}
