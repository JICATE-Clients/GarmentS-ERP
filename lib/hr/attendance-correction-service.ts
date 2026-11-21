import "server-only";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { addDays, dayOfWeek, endOfMonth, today } from "@/lib/calendar";
import { fmtTime } from "@/lib/format";
import { nowTime } from "@/lib/calendar";
import { readPunches } from "@/lib/hr/punch-read";
import { listCategoryTimings } from "@/lib/masters/category-timing-service";
import { shiftMinutes, timingOn, type CategoryTiming } from "@/lib/masters/category-timing-types";
import { computeGroupDays, type Person, type PersonDay } from "./timing-calc";
import { ATTENDANCE_START } from "./attendance-correction-types";
import type {
  AttDay,
  AttPerson,
  AttTotals,
  AttendanceSheet,
  DayCode,
  DayPart,
  PunchIssue,
  PersonKind,
} from "./attendance-correction-types";

// created-by: exempt -- a month worked out per person from punches, not a listing of records.

/**
 * ATTENDANCE CORRECTION — THE MONTH, PER PERSON (user 2026-11-16).
 *
 * Every day of the month is worked out from four sources, in this order, and
 * the first that answers wins:
 *
 *   1. HR's correction for that day (hr_attendance_corrections, 0848);
 *   2. the person's week off (blank = Sunday) — WO; Sunday wins over a holiday on it;
 *   3. a holiday (the Calendar) — HL;
 *   4. APPROVED Time Off covering the day — OD / CL / EL / SL / CO / LOP by the
 *      leave type's code; a half day leaves the other half to the punches;
 *   5. the punches, judged by the same rules as the HR dashboard
 *      (`computeGroupDays`: the category's hours and grace) — P when they came,
 *      A when they did not, and PD (PENDING) when they came IMPROPERLY: late
 *      by any minute past the grace, out any minute before Punch Out, or a
 *      punch missing — with no Permission / On Duty / Leave / Regularise for
 *      that date (user 2026-11-17: "they punched in and out, so definitely not
 *      absent … it should show as pending"). Once the month has closed, a day
 *      still pending is A (user's choice: "A at month end").
 *
 * A day before joining, after leaving, or still to come counts as nothing.
 * Permission (short time off) never changes a day; its minutes are summed.
 */

const PRESENT = new Set(["inside", "stepped_out", "left", "left_early"]);
const WEEK_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const LEAVE_CODES = new Set<DayCode>(["OD", "CL", "EL", "SL", "CO", "LOP"]);
/** A leave type whose code is not one of ours counts by whether it is paid. */
const PAID_DEFAULT: DayCode = "CL";

type PersonRow = {
  id: string;
  name: string;
  code: string | null;
  biometric_id: string | null;
  week_off: string | null;
  joined_date: string | null;
  date_of_leaving: string | null;
  category_id: string | null;
  category: { name: string } | null;
  department_id: string | null;
  department: { name: string | null; short_name: string } | null;
  designation: { name: string } | null;
};

type TimeOffRow = {
  staff_id: string | null;
  worker_id: string | null;
  request_category: string;
  day_part: string;
  start_date: string;
  end_date: string;
  duration_minutes: number | null;
  leave_type: { code: string; name: string; is_paid: boolean } | null;
};

function leaveCode(t: TimeOffRow): DayCode {
  const code = (t.leave_type?.code ?? "").trim().toUpperCase();
  const name = (t.leave_type?.name ?? "").trim().toUpperCase();
  if (code === "OD" || name.includes("ON DUTY")) return "OD";
  if (t.request_category === "compensatory_off" || code === "CO") return "CO";
  if (LEAVE_CODES.has(code as DayCode)) return code as DayCode;
  if (name.includes("SICK")) return "SL";
  if (name.includes("EARNED")) return "EL";
  return t.leave_type?.is_paid === false ? "LOP" : PAID_DEFAULT;
}

const clock = (ms: number | null) => (ms == null ? null : fmtTime(nowTime(new Date(ms))));

export function totalsOf(days: AttDay[]): AttTotals {
  const t: AttTotals = {
    totalDays: 0, weekOff: 0, holidays: 0, workingDays: 0, present: 0, od: 0, cl: 0, el: 0, sl: 0,
    co: 0, lop: 0, absent: 0, pending: 0, upcoming: 0, late: 0, permissionMin: 0, permCoMin: 0, paidDays: 0, corrections: 0,
  };
  const key: Record<DayCode, keyof AttTotals | null> = {
    P: "present", HD: null, A: "absent", OD: "od", CL: "cl", EL: "el", SL: "sl", CO: "co", LOP: "lop", WO: "weekOff", H: "holidays", PD: "pending",
  };
  // THE WHOLE MONTH, FROM THE CALENDAR (user 2026-11-16: "total days for
  // everyone … Sunday is 5 … unless their week off differs in their staff
  // record"). Total Days, WO, HL and WD count every day of the person's
  // employment in the month — days still to come included — so they are the
  // same for everyone with the same week off. Paid counts only days already
  // judged: a Sunday still to come is not yet paid.
  let paidOffs = 0;
  for (const d of days) {
    if (!d.counted) continue;
    t.totalDays++;
    if (d.future && !d.parts.length) {
      t.upcoming++;
      continue;
    }
    if (!d.future) for (const p of d.parts) if (p.code === "WO" || p.code === "H") paidOffs += p.w;
    if (d.corrected) t.corrections++;
    if (d.lateMin > 0 && d.parts.some((p) => p.code === "P")) t.late++;
    t.permissionMin += d.permissionMin;
    t.permCoMin += d.permCoMin;
    for (const p of d.parts) {
      const k = key[p.code];
      if (k) (t[k] as number) += p.w;
    }
  }
  t.workingDays = t.totalDays - t.weekOff - t.holidays;
  // SL is paid only if the leave type says so; it is unpaid in this setup (0770 seed).
  t.paidDays = t.present + t.od + t.cl + t.el + t.co + paidOffs;
  return t;
}

/**
 * `only`: ONE person's month — the employee's own Calendar (user 2026-11-17:
 * "they have to see their present, absent and everything also in there").
 * Read with the privileged client because a self-service login holds no unit
 * (RLS would show it nothing), and every read is pinned to that one id, which
 * the CALLER takes from the session, never from the request.
 */
export async function getAttendanceSheet(
  month: string,
  kind: PersonKind,
  only?: string,
  /**
   * `system`: the morning Pending alert (no session) — every person.
   * `departments`: a HOD's view (lib/hr/attendance-scope.ts) — only these departments.
   * Both read with the privileged client; the filter here is what limits them.
   */
  opts: { system?: boolean; departments?: string[] } = {},
): Promise<AttendanceSheet> {
  const privileged = !!only || !!opts.system || !!opts.departments;
  const s = privileged ? createAdminClient() : await createClient();
  const from = `${month}-01`;
  const to = endOfMonth(from);
  const todayIst = today();
  const lastJudged = to < todayIst ? to : todayIst;
  // The month is over: a day still pending now counts as absent.
  const monthClosed = to < todayIst;
  const table = kind === "staff" ? "staff" : "workers";
  const sel =
    "id, name, code, biometric_id, week_off, joined_date, date_of_leaving, category_id, category:employee_categories!category_id(name), " +
    "department_id, department:departments!department_id(name, short_name), designation:designations!designation_id(name)";

  const idCol = kind === "staff" ? "staff_id" : "worker_id";
  const fromIso = `${addDays(from, -1)}T00:00:00+05:30`; // a night shift's day starts the evening before
  const toIso = `${addDays(to, 2)}T00:00:00+05:30`;
  type Punch = { id: number; user_id: string; punch_time: string };

  // One person: their card number first, so only THEIR punches are read.
  let onlyBio: string | null = null;
  if (only) {
    const one = await s.from(table).select("biometric_id").eq("id", only).maybeSingle();
    if (one.error) throw new Error(one.error.message);
    onlyBio = String((one.data as { biometric_id: string | null } | null)?.biometric_id ?? "").trim() || null;
  }
  const punchesOf = async (): Promise<{ rows: Punch[]; capped: boolean }> => {
    if (!only) return readPunches<Punch>(s, "id, user_id, punch_time", fromIso, toIso);
    if (!onlyBio) return { rows: [], capped: false };
    const r = await s
      .from("punches")
      .select("id, user_id, punch_time")
      .eq("user_id", onlyBio)
      .gte("punch_time", fromIso)
      .lt("punch_time", toIso)
      .order("punch_time")
      .order("id");
    if (r.error) throw new Error(`punches: ${r.error.message}`);
    return { rows: (r.data ?? []) as Punch[], capped: false };
  };

  // One person (their own Calendar) is read whether or not the record is active.
  let peopleQ = only ? s.from(table).select(sel) : s.from(table).select(sel).eq("is_active", true);
  // Management (owners) do not punch — never on the register (user 2026-11-21).
  if (kind === "staff" && !only) peopleQ = peopleQ.neq("employment_type", "Management");
  let offQ = s
    .from("timeoff_requests")
    .select(
      "staff_id, worker_id, request_category, day_part, start_date, end_date, duration_minutes, leave_type:timeoff_leave_types!leave_type_id(code, name, is_paid)",
    )
    .eq("status", "approved")
    .not(idCol, "is", null)
    .lte("start_date", to)
    .gte("end_date", from);
  let corrQ = s
    .from("hr_attendance_corrections")
    .select("staff_id, worker_id, work_date, status, reason")
    .not(idCol, "is", null)
    .gte("work_date", from)
    .lte("work_date", to);
  if (opts.departments) peopleQ = peopleQ.in("department_id", opts.departments.length ? opts.departments : ["00000000-0000-0000-0000-000000000000"]);
  if (only) {
    peopleQ = peopleQ.eq("id", only);
    offQ = offQ.eq(idCol, only);
    corrQ = corrQ.eq(idCol, only);
  }

  // Regularise requests still waiting on HOD / HR — the Improper punches view says so.
  let askQ = s
    .from("timeoff_requests")
    .select("staff_id, worker_id, start_date")
    .eq("status", "pending")
    .eq("request_category", "regularisation")
    .not(idCol, "is", null)
    .gte("start_date", from)
    .lte("start_date", to);
  if (only) askQ = askQ.eq(idCol, only);

  const [peopleRes, timings, punchRead, timeOffRes, holidayRes, corrRes, askRes] = await Promise.all([
    peopleQ.order("name"),
    // The category hours, read with the same client: a self-service login
    // may not be able to read them through RLS, and late / present needs them.
    privileged
      ? s.from("hr_category_timings").select("*").order("effective_from").then((r) => (r.data ?? []) as CategoryTiming[])
      : listCategoryTimings(),
    punchesOf(),
    offQ,
    s.from("holidays").select("name, pay_type, holiday_date, end_date").lte("holiday_date", to),
    corrQ,
    askQ,
  ]);
  const asked = new Set(
    ((askRes.data ?? []) as { staff_id: string | null; worker_id: string | null; start_date: string }[]).map(
      (a) => `${a.staff_id ?? a.worker_id}|${a.start_date}`,
    ),
  );
  if (peopleRes.error) throw new Error(peopleRes.error.message);
  if (timeOffRes.error) throw new Error(timeOffRes.error.message);
  if (holidayRes.error) throw new Error(holidayRes.error.message);
  // 0848 not run yet: the month still calculates, corrections stay off.
  const correctionsReady = !corrRes.error;

  const rows = (peopleRes.data ?? []) as unknown as PersonRow[];

  // ---- the calendar ----
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const holidays = new Map<string, boolean>(); // date → paid
  for (const h of (holidayRes.data ?? []) as { pay_type: string | null; holiday_date: string; end_date: string | null }[]) {
    const last = h.end_date ?? h.holiday_date;
    for (let d = h.holiday_date < from ? from : h.holiday_date; d <= last && d <= to; d = addDays(d, 1)) {
      holidays.set(d, h.pay_type !== "LOP");
    }
  }

  // ---- punches → present / late per day, by the dashboard's rules ----
  const people: Person[] = [];
  const bioOf = new Map<string, string>();
  /* A CARD ON TWO RECORDS IS SAID, NEVER SETTLED QUIETLY (2026-11-17). The
     punches can only be one person's, and the first record alphabetically
     used to take them silently — THIRUGNANAM P (card 3372) read A every day
     while a test record holding the same number read P. Still the first record
     gets them (nothing here can know which is right), but the screen names
     both so HR fixes the card number. */
  const seen = new Map<string, string>(); // card → first holder's name
  const shared = new Map<string, string[]>();
  for (const r of rows) {
    const bio = String(r.biometric_id ?? "").trim();
    if (!bio) continue;
    if (seen.has(bio)) {
      shared.set(bio, [...(shared.get(bio) ?? [seen.get(bio)!]), r.name]);
      continue;
    }
    seen.set(bio, r.name);
    bioOf.set(r.id, bio);
    people.push({
      bio,
      key: `${kind}:${r.id}`,
      name: r.name,
      code: r.code,
      kind,
      categoryId: r.category_id,
      categoryName: r.category?.name ?? null,
      departmentId: r.department_id,
      departmentName: r.department ? r.department.name || r.department.short_name : null,
    });
  }
  const now = Date.now();
  const judged = new Map<string, Map<string, PersonDay>>(); // date → bio → day
  for (const d of days) {
    if (d > lastJudged || !people.length) continue;
    const groups = computeGroupDays(people, punchRead.rows, timings, now, d);
    judged.set(d, new Map(groups.flatMap((g) => g.people.map((p) => [p.person.bio, p] as const))));
  }

  // ---- approved Time Off, per person per day ----
  type Off = { code: DayCode; half: boolean };
  const offs = new Map<string, Map<string, Off>>(); // personId → date → leave
  const perm = new Map<string, Map<string, number>>(); // personId → date → minutes
  const permCo = new Map<string, Map<string, number>>(); // the same, PERMISSION COMP-OFF
  const regularised = new Set<string>(); // `${personId}|${date}` — an approved Regularise
  for (const t of (timeOffRes.data ?? []) as unknown as TimeOffRow[]) {
    const pid = (kind === "staff" ? t.staff_id : t.worker_id) as string;
    if (t.request_category === "regularisation") {
      for (let d = t.start_date < from ? from : t.start_date; d <= t.end_date && d <= to; d = addDays(d, 1)) regularised.add(`${pid}|${d}`);
      continue;
    }
    if (t.request_category === "short_time_off" || t.day_part === "hourly") {
      // PERMISSION COMP-OFF (0849) spends extra hours worked, not permission.
      const pco = (t.leave_type?.code ?? "").trim().toUpperCase() === "PCO";
      const into = pco ? permCo : perm;
      const m = into.get(pid) ?? new Map<string, number>();
      m.set(t.start_date, (m.get(t.start_date) ?? 0) + (t.duration_minutes ?? 0));
      into.set(pid, m);
      continue;
    }
    const code = leaveCode(t);
    const half = t.day_part === "first_half" || t.day_part === "second_half";
    const m = offs.get(pid) ?? new Map<string, Off>();
    for (let d = t.start_date < from ? from : t.start_date; d <= t.end_date && d <= to; d = addDays(d, 1)) {
      // On Duty outranks a leave on the same day — the stronger reason they were away.
      const prev = m.get(d);
      if (!prev || (code === "OD" && prev.code !== "OD") || (prev.half && !half)) m.set(d, { code, half });
    }
    offs.set(pid, m);
  }

  const corrections = new Map<string, { status: DayCode; reason: string }>(); // `${id}|${date}`
  if (correctionsReady) {
    for (const c of (corrRes.data ?? []) as { staff_id: string | null; worker_id: string | null; work_date: string; status: DayCode; reason: string }[]) {
      corrections.set(`${c.staff_id ?? c.worker_id}|${c.work_date}`, { status: c.status, reason: c.reason });
    }
  }

  const fromCode = (c: DayCode): DayPart[] => (c === "HD" ? [{ code: "P", w: 0.5 }, { code: "A", w: 0.5 }] : [{ code: c, w: 1 }]);

  const out: AttPerson[] = rows.map((r) => {
    const bio = bioOf.get(r.id) ?? null;
    const weekOff = WEEK_DAYS.indexOf(r.week_off ?? "Sunday");
    const list: AttDay[] = days.map((d) => {
      const pd = bio ? judged.get(d)?.get(bio) : undefined;
      const came = !!pd && PRESENT.has(pd.status);
      const base: AttDay = {
        date: d,
        parts: [],
        calculated: [],
        corrected: null,
        firstIn: came ? clock(pd!.firstAt) : null,
        lastOut: came && pd!.lastAt !== pd!.firstAt ? clock(pd!.lastAt) : null,
        lateMin: came ? pd!.lateMin : 0,
        earlyMin: came ? pd!.earlyMin : 0,
        workedMin: came && pd!.lastAt && pd!.firstAt && pd!.lastAt > pd!.firstAt ? Math.round((pd!.lastAt - pd!.firstAt) / 60_000) : 0,
        shiftMin: (() => {
          const t = timingOn(timings, r.category_id, d);
          return t ? shiftMinutes(t) : null;
        })(),
        issues: [],
        coveredBy: null,
        regulariseAsked: false,
        permissionMin: perm.get(r.id)?.get(d) ?? 0,
        permCoMin: permCo.get(r.id)?.get(d) ?? 0,
        // Today, before they have come in, is not yet an absence.
        future: d > lastJudged || (d === todayIst && !came),
        counted: true,
      };
      const employed = d >= ATTENDANCE_START && (!r.joined_date || d >= r.joined_date) && (!r.date_of_leaving || d <= r.date_of_leaving);
      if (!employed) return { ...base, future: false, counted: false };

      // The calendar's answer, known for every day of the month in advance.
      // SUNDAY WINS over a holiday on it (user 2026-11-16: Deepavali on Sunday
      // 8/11 stays WO — the day was off already).
      const calDay: DayPart[] | null =
        weekOff >= 0 && dayOfWeek(d) === weekOff
          ? [{ code: "WO", w: 1 }]
          : holidays.has(d)
            ? [{ code: "H", w: 1 }] // a holiday is always paid (user 2026-11-16)
            : null;
      if (base.future) return calDay ? { ...base, calculated: calDay, parts: calDay } : base;

      let calc: DayPart[];
      const off = offs.get(r.id)?.get(d);
      if (calDay) calc = calDay;
      else if (off && !off.half) calc = [{ code: off.code, w: 1 }];
      else {
        // An improper punch — late, early, or one punch of the pair missing
        // (an odd count on a day already over; today they may still be in).
        const issues: PunchIssue[] = [];
        if (came) {
          if (pd!.lateMin > 0) issues.push("late");
          // TODAY IS NOT OVER: the dashboard's rules read a judged day as it
          // stood at its close, so a last punch at lunch would read "left early"
          // while they are still at work. Early is only judged once the day has
          // gone; coming in late today is already a fact.
          if (pd!.earlyMin > 0 && d < todayIst) issues.push("early");
          if (pd!.status === "inside" && d < todayIst) issues.push("missing");
        }
        base.issues = issues;
        base.regulariseAsked = asked.has(`${r.id}|${d}`);
        const permitted = (base.permissionMin > 0 || base.permCoMin > 0) ? "permission" : null;
        base.coveredBy = !issues.length
          ? null
          : regularised.has(`${r.id}|${d}`)
            ? "regularised"
            : permitted ?? (off ? "leave" : null);
        const mark: DayCode = !came ? "A" : issues.length && !base.coveredBy ? (monthClosed ? "A" : "PD") : "P";
        calc = off ? [{ code: mark, w: 0.5 }, { code: off.code, w: 0.5 }] : [{ code: mark, w: 1 }];
      }

      const fix = corrections.get(`${r.id}|${d}`) ?? null;
      return { ...base, calculated: calc, parts: fix ? fromCode(fix.status) : calc, corrected: fix };
    });
    return {
      key: `${kind}:${r.id}`,
      id: r.id,
      kind,
      code: r.code,
      name: r.name,
      biometricId: bio,
      departmentId: r.department_id,
      departmentName: r.department ? r.department.name || r.department.short_name : null,
      categoryId: r.category_id,
      categoryName: r.category?.name ?? null,
      designationName: r.designation?.name ?? null,
      totals: totalsOf(list),
      days: list,
    };
  });

  const uniq = (pairs: [string | null, string | null][]) =>
    [...new Map(pairs.filter((p): p is [string, string] => !!p[0] && !!p[1])).entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));

  return {
    month,
    kind,
    people: out,
    departments: uniq(out.map((p) => [p.departmentId, p.departmentName])),
    categories: uniq(out.map((p) => [p.categoryId, p.categoryName])),
    correctionsReady,
    capped: punchRead.capped,
    sharedCards: [...shared].map(([card, names]) => ({ card, names })),
  };
}
