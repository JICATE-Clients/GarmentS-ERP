"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { attendanceScope } from "./attendance-scope";
import { can } from "@/lib/auth/server";
import { today } from "@/lib/calendar";
import { getAttendanceSheet } from "./attendance-correction-service";
import { ATTENDANCE_START, DAY_CODES, type AttDay, type AttTotals, type DayCode, type PersonKind } from "./attendance-correction-types";

/**
 * Attendance Correction — HR sets or clears one person's day (0848). The table
 * holds only the exceptions; clearing a correction puts the calculated day back.
 */

type R = { ok: true } | { ok: false; error: string };

const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

export async function saveAttendanceCorrection(input: {
  kind: PersonKind;
  personId: string;
  date: string;
  status: DayCode;
  reason: string;
}): Promise<R> {
  if (!(await can("hr_payroll", "edit"))) return { ok: false, error: "You don't have permission to correct attendance." };
  const reason = input.reason.trim().toUpperCase();
  if (!reason) return { ok: false, error: "Give a reason for the correction." };
  if (!(DAY_CODES as readonly string[]).includes(input.status)) return { ok: false, error: "Pick what the day should be." };
  if (!isDate(input.date)) return { ok: false, error: "That date is not valid." };

  const s = await createClient();
  const col = input.kind === "staff" ? "staff_id" : "worker_id";
  const existing = await s
    .from("hr_attendance_corrections")
    .select("id")
    .eq(col, input.personId)
    .eq("work_date", input.date)
    .maybeSingle();
  if (existing.error) return { ok: false, error: existing.error.message };
  const res = existing.data
    ? await s.from("hr_attendance_corrections").update({ status: input.status, reason }).eq("id", existing.data.id)
    : await s.from("hr_attendance_corrections").insert({ [col]: input.personId, work_date: input.date, status: input.status, reason });
  if (res.error) return { ok: false, error: res.error.message };
  revalidatePath("/hr/attendance-correction");
  return { ok: true };
}

export async function clearAttendanceCorrection(input: { kind: PersonKind; personId: string; date: string }): Promise<R> {
  if (!(await can("hr_payroll", "edit"))) return { ok: false, error: "You don't have permission to correct attendance." };
  if (!isDate(input.date)) return { ok: false, error: "That date is not valid." };
  const s = await createClient();
  const col = input.kind === "staff" ? "staff_id" : "worker_id";
  const res = await s.from("hr_attendance_corrections").delete().eq(col, input.personId).eq("work_date", input.date);
  if (res.error) return { ok: false, error: res.error.message };
  revalidatePath("/hr/attendance-correction");
  return { ok: true };
}

export interface HistoryMonth {
  month: string; // YYYY-MM
  days: AttDay[];
  totals: AttTotals;
}

/**
 * ONE PERSON'S WHOLE ATTENDANCE HISTORY — every month from the day attendance
 * starts being counted (ATTENDANCE_START) to this month, newest first (user
 * 2026-11-17: "a + button … to slide open the attendance of the employee …
 * like a school attendance, 1 to 30 or 31 of every month"). Each month is
 * the same calculation as the sheet, HR's corrections included.
 *
 * Refused unless the viewer may see this screen AND can see this person
 * through their own access (RLS: their unit) — the month itself is then read
 * for that one id.
 */
export async function loadAttendanceHistory(
  kind: PersonKind,
  personId: string,
): Promise<{ ok: true; months: HistoryMonth[] } | { ok: false; error: string }> {
  if (!(await can("hr_payroll", "view"))) return { ok: false, error: "You don't have permission to see attendance." };
  // A HOD may open only their own departments' people; HR / ED / admins anyone in their unit.
  const scope = await attendanceScope();
  const s = scope.all ? await createClient() : createAdminClient();
  const seen = await s
    .from(kind === "staff" ? "staff" : "workers")
    .select("id, joined_date, department_id")
    .eq("id", personId)
    .maybeSingle();
  if (seen.error) return { ok: false, error: seen.error.message };
  if (!seen.data) return { ok: false, error: "That person is not in your unit." };
  if (!scope.all && !scope.departments.includes((seen.data as { department_id: string | null }).department_id ?? "")) {
    return { ok: false, error: "That person is not in your department." };
  }

  const joined = (seen.data as { joined_date: string | null }).joined_date;
  const first = [ATTENDANCE_START.slice(0, 7), joined?.slice(0, 7) ?? ""].sort().pop() as string;
  const last = today().slice(0, 7);
  const months: string[] = [];
  for (let m = last; m >= first; ) {
    months.push(m);
    const [y, mo] = m.split("-").map(Number);
    m = mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
    if (months.length > 60) break; // five years is the most one panel shows
  }
  try {
    const out = await Promise.all(
      months.map(async (m) => {
        const p = (await getAttendanceSheet(m, kind, personId)).people[0];
        return p ? { month: m, days: p.days, totals: p.totals } : null;
      }),
    );
    return { ok: true, months: out.filter((x): x is HistoryMonth => !!x) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not read the attendance." };
  }
}
