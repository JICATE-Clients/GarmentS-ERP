import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { can, getAppUser, requirePermission } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui/page-header";
import { buttonClasses } from "@/components/ui/button";
import { today } from "@/lib/calendar";
import { fmtDate } from "@/lib/format";
import { getAttendanceSheet } from "@/lib/hr/attendance-correction-service";
import { ATTENDANCE_START } from "@/lib/hr/attendance-correction-types";
import { CalendarGrid, MyMonthSummary, type CalHoliday } from "./calendar-client";

export const metadata = { title: "Calendar" };

/**
 * HR ▸ Time Off ▸ Calendar — the COMPANY's calendar, nobody's leave
 * (user 2026-11-16: "no employees leave or anything should show in this
 * calendar, this is the common calendar … no employees should involve here").
 *
 * It shows the days that apply to everyone: HL on a holiday, WO on a Sunday.
 * HR clicks a day to mark it a holiday or to change / remove one — the same
 * rows as Master Data ▸ Holiday, read at once by Attendance Correction and by
 * leave counting. A holiday is always paid (no LOP choice): "hl is we are
 * giving them or a govt holiday, then how can it be lop".
 *
 * Who is on leave is on the Time Off request screens, not here.
 *
 * AN EMPLOYEE SEES THEIR OWN DAYS ON IT (user 2026-11-17: "every employee …
 * can see the holidays and WO in there, but they have to see their present,
 * absent and everything also in there"). For a self-service login — a staff
 * member who does not edit the Calendar — each day also carries THEIR answer
 * (P / A / CL / OD / LOP …, in and out times), worked out exactly as
 * Attendance Correction works it out, HR's corrections included. It is only
 * ever their own: the id comes from the session, never from the URL. Someone
 * who edits the Calendar (HR) keeps the company view.
 */

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
function shiftMonth(ym: string, by: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default async function Page({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  await requirePermission("hr_payroll", "view");
  const sp = await searchParams;
  const t0 = today();
  const ym = sp.month && /^\d{4}-\d{2}$/.test(sp.month) ? sp.month : t0.slice(0, 7);
  const [y, m] = ym.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const first = iso(y, m, 1);
  const last = iso(y, m, days);

  const s = await createClient();
  const [hol, canEdit] = await Promise.all([
    s.from("holidays").select("id, name, category, holiday_date, end_date").lte("holiday_date", last).order("holiday_date"),
    can("hr_payroll", "edit").then(async (ok) => ok || (await can("masters", "edit"))),
  ]);
  if (hol.error) throw new Error(hol.error.message);

  const me = await getAppUser();
  const myId = !canEdit ? (me?.myStaffId ?? null) : null;
  const mine =
    myId && ym >= ATTENDANCE_START.slice(0, 7) ? ((await getAttendanceSheet(ym, "staff", myId)).people[0] ?? null) : null;
  const holidays = ((hol.data ?? []) as CalHoliday[]).filter((h) => (h.end_date ?? h.holiday_date) >= first);

  const cells: { date: string | null }[] = [];
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // Monday first
  for (let i = 0; i < lead; i++) cells.push({ date: null });
  for (let d = 1; d <= days; d++) cells.push({ date: iso(y, m, d) });
  while (cells.length % 7) cells.push({ date: null });

  const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Calendar"
        description={myId ? "Your attendance, holidays (HL) and week offs (WO)." : "The company's holidays (HL) and week offs (WO), for everyone."}
      />

      <div className="flex items-center gap-2">
        <Link
          href={`?month=${shiftMonth(ym, -1)}`}
          aria-label="Previous month"
          className={buttonClasses({ variant: "outline", className: "w-9 px-0" })}
        >
          <ChevronLeft className="size-4" />
        </Link>
        <h2 className="min-w-44 text-center text-lg font-bold text-primary">{monthName}</h2>
        <Link
          href={`?month=${shiftMonth(ym, 1)}`}
          aria-label="Next month"
          className={buttonClasses({ variant: "outline", className: "w-9 px-0" })}
        >
          <ChevronRight className="size-4" />
        </Link>
        {ym !== t0.slice(0, 7) && (
          <Link href="?" className="ml-2 text-sm text-primary hover:underline">
            This month
          </Link>
        )}
      </div>

      {mine && <MyMonthSummary totals={mine.totals} />}

      <CalendarGrid cells={cells} holidays={holidays} today={t0} canEdit={canEdit} myDays={mine?.days ?? null} />

      {holidays.length > 0 && (
        <p className="text-sm">
          <span className="font-semibold text-danger">Holidays this month: </span>
          {holidays.map((h, i) => (
            <span key={h.id}>
              {i > 0 && " · "}
              {h.name} ({fmtDate(h.holiday_date)}
              {h.end_date ? ` – ${fmtDate(h.end_date)}` : ""})
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
