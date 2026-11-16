"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { DAY_CODES, type DayCode, type PersonKind } from "./attendance-correction-types";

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
  if (!DAY_CODES.includes(input.status)) return { ok: false, error: "Pick what the day should be." };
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
