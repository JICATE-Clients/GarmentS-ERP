"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { HOLIDAY_CATEGORIES, type HolidayCategory } from "@/lib/masters/holiday-types";

/**
 * Time Off ▸ Calendar — where HR decides the days (user 2026-11-16: "fix the
 * calendar … where they decide all the leaves, holidays, week off and all").
 *
 * HOLIDAYS are the Master Data ▸ Holiday rows — one table, so a day marked here
 * shows there and the reverse, and Attendance Correction and leave counting
 * read it straight away. That table's policies ask `masters` rights; HR keeps
 * the calendar on `hr_payroll`, so the write is checked here (either right) and
 * made with the privileged client.
 *
 * A holiday from here is always PAID (user 2026-11-16: "hl is we are giving
 * them or a govt holiday, then how can it be lop").
 */

type R = { ok: true } | { ok: false; error: string };
const bad = (error: string): R => ({ ok: false, error });
const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

async function mayEditCalendar(): Promise<boolean> {
  return (await can("hr_payroll", "edit")) || (await can("masters", "edit"));
}

function rev() {
  revalidatePath("/hr/time-off/calendar");
  revalidatePath("/hr/attendance-correction");
  revalidatePath("/masters/hr/holiday");
}

export async function saveCalendarHoliday(input: {
  id: string | null;
  date: string;
  endDate: string | null;
  name: string;
  category: HolidayCategory | null;
}): Promise<R> {
  if (!(await mayEditCalendar())) return bad("You don't have permission to change holidays.");
  const name = input.name.trim().toUpperCase();
  if (!name) return bad("Give the holiday a name.");
  if (!isDate(input.date)) return bad("Pick the holiday date.");
  const end = input.endDate && input.endDate > input.date ? input.endDate : null;
  if (input.endDate && !isDate(input.endDate)) return bad("The To date is not valid.");
  if (input.category && !HOLIDAY_CATEGORIES.includes(input.category)) return bad("Pick a category.");

  const db = createAdminClient();
  // Two holidays on one day would make "which one is it" unanswerable.
  const { data: clash, error: clashErr } = await db
    .from("holidays")
    .select("id, name, holiday_date, end_date")
    .lte("holiday_date", end ?? input.date);
  if (clashErr) return bad(clashErr.message);
  const other = (clash ?? []).find(
    (h: { id: string; holiday_date: string; end_date: string | null }) =>
      h.id !== input.id && (h.end_date ?? h.holiday_date) >= input.date,
  ) as { name: string } | undefined;
  if (other) return bad(`${other.name} is already on these dates.`);

  const row = {
    entry_date: input.date,
    category: input.category,
    name,
    pay_type: "Paid Holiday",
    is_date_range: !!end,
    holiday_date: input.date,
    end_date: end,
  };
  const res = input.id
    ? await db.from("holidays").update(row).eq("id", input.id)
    : await db.from("holidays").insert(row);
  if (res.error) return bad(res.error.message);
  rev();
  return { ok: true };
}

export async function removeCalendarHoliday(id: string): Promise<R> {
  if (!(await mayEditCalendar())) return bad("You don't have permission to change holidays.");
  const db = createAdminClient();
  const res = await db.from("holidays").delete().eq("id", id);
  if (res.error) return bad(res.error.message);
  rev();
  return { ok: true };
}
