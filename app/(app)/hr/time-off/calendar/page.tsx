import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { can, getAppUser, requirePermission } from "@/lib/auth/server";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { timingOn, type CategoryTiming } from "@/lib/masters/category-timing-types";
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
/** "09:00:00" → "9:00 AM". */
function clock(t: string): string {
  const [h, mi] = t.split(":").map(Number);
  return `${h % 12 || 12}:${String(mi).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/**
 * "MY TIME : 9:00 AM TO 7:00 PM" (user 2026-11-27: "in up for everyone, their own punch in and
 * punch out time shown"). The Punch In / Punch Out of the person's Employee Category on Work
 * Timing — the same timing Attendance Correction judges late / early against — as it stands
 * today. Shown to EVERYONE who is on the staff master, HR included (unlike the per-day codes,
 * which stand down for the Calendar's editors). The id comes from the session, so it is only
 * ever their own; read past RLS because a self-service login may not read the timings table,
 * and nothing but this one row is read.
 */
async function myTiming(
  staffId: string | null,
  email: string | null,
  day: string,
): Promise<{ staffId: string; time: { in: string; out: string } | null } | null> {
  const a = createAdminClient();
  /* FOR EVERY LOGIN, NOT ONLY SELF-SERVICE (user 2026-11-27: "it is still not showing").
     `myStaffId` is deliberately null for a Super Admin or an HR-role holder — that is what
     sends them to the Staff LIST instead of My Profile — so the banner never reached HR. Its
     own lookup: the session's staff id when there is one, else the staff row with this
     login's e-mail (case only; %, _ and  escaped, the same match self-service.ts makes). */
  const mail = email?.trim().toLowerCase();
  // unbounded-read: exempt -- always narrowed below (by id or e-mail, else return) and read with .limit(1)
  let q = a.from("staff").select("id, category_id");
  if (staffId) q = q.eq("id", staffId);
  else if (mail) q = q.ilike("email", mail.replace(/[\\%_]/g, (c) => "\\" + c));
  else return null;
  const { data: rows } = await q.order("created_at").limit(1);
  const row = (rows ?? [])[0] as { id: string; category_id: string | null } | undefined;
  if (!row) return null;
  const cat = row.category_id;
  if (!cat) return { staffId: row.id, time: null };
  const { data } = await a
    .from("hr_category_timings")
    .select("id, category_id, in_time, out_time, effective_from")
    .eq("category_id", cat);
  const t = timingOn((data ?? []) as CategoryTiming[], cat, day);
  return { staffId: row.id, time: t ? { in: clock(t.in_time), out: clock(t.out_time) } : null };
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
  const self = me ? await myTiming(me.myStaffId ?? null, me.email ?? null, t0) : null;
  const myTime = self?.time ?? null;
  /* EVERYONE SEES THEIR OWN ATTENDANCE (user 2026-11-27: "their attendance should show to all
     of them — super admin, HOD, HR can't see it, fix it"). It used to stand down for whoever
     can edit the Calendar, so HR and the Super Admin got the company view only. Now anyone
     with a staff record gets their own days; an editor still clicks a day to mark a holiday. */
  const myId = self?.staffId ?? null;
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
    <div className="space-y-3">
      <PageHeader
        title="Calendar"
        // No "← Back" (user 2026-11-27: "remove it and bring all of it up"): the sidebar is the
        // way out, and without it the header row takes no height, so the month sits at the top.
        back={false}
        description={myId ? "Your attendance, holidays (HL) and week offs (WO)." : "The company's holidays (HL) and week offs (WO), for everyone."}
      />

      {/* ONE ROW, LEFT TO RIGHT, NO GAPS (user 2026-11-27: "there is space in between left and
          right side"): month · This month · My time, each straight after the last. Centring My
          time left an empty stretch either side of it. On a phone the row wraps. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex flex-wrap items-center gap-2">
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
        {myTime && (
          <p className="rounded-lg border border-primary/30 bg-primary-soft px-4 py-1.5 text-base">
            <span className="font-semibold text-muted-foreground">My time : </span>
            <span className="font-bold tabular-nums text-primary">
              {myTime.in} to {myTime.out}
            </span>
          </p>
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
