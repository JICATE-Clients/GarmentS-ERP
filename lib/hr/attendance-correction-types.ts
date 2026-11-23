/**
 * Attendance Correction (Time & Attendance) — the final attendance of a month,
 * one row per person (user 2026-11-16). Shared by the server service and the
 * screen, so nothing here may import server-only code.
 */

/** A day's code, as the sheet prints it and as a correction stores it (0848). */
/** What HR may correct a day TO (0848's check constraint). */
export const DAY_CODES = ["P", "HD", "A", "OD", "CL", "EL", "SL", "CO", "LOP", "WO", "H"] as const;
/**
 * PD — PENDING (user 2026-11-17): they punched, so they were not absent, but
 * came late, left early or missed a punch with nothing asked for. It waits on
 * a Permission / On Duty / Leave or a Regularise request for that date; once
 * the month has closed, a day still pending is A. Never stored, never a
 * correction target — always worked out.
 */
export type DayCode = (typeof DAY_CODES)[number] | "PD";

/** Why a day is pending. */
export type PunchIssue = "late" | "early" | "missing";
export const PUNCH_ISSUE_LABEL: Record<PunchIssue, string> = {
  late: "came late",
  early: "left early",
  missing: "a punch is missing",
};

export const DAY_CODE_LABEL: Record<DayCode, string> = {
  P: "Present",
  HD: "Half day",
  A: "Absent",
  OD: "On duty",
  CL: "Casual leave",
  EL: "Earned leave",
  SL: "Sick leave",
  CO: "Comp off",
  LOP: "Loss of pay",
  WO: "Week off",
  H: "Holiday",
  PD: "Pending — late, early or a missing punch, nothing applied",
};

export interface DayPart {
  code: DayCode;
  w: number;
}

/**
 * What the sheet PRINTS for a code. A holiday is stored as "H" (0848's check
 * constraint) and printed "HL" (user 2026-11-16: "change hol as HL").
 */
export function codeText(code: DayCode): string {
  return code === "H" ? "HL" : code;
}

/** "P", or "P/CL" for a split day; "" for none. */
export function partsLabel(parts: DayPart[]): string {
  return parts.map((p) => codeText(p.code)).join("/");
}

/**
 * Attendance is counted FROM this date (user 2026-11-16: "i want the real data
 * from the nov 1 2026"). Days before it count as nothing.
 *
 * TEMPORARILY 1 OCTOBER (user 2026-11-18): October is opened to test EDP with
 * dummy punches (device DUMMY-TEST, 1-22 Oct). The machines started on 23 Oct,
 * so everyone else reads A for 1-22 Oct. Set back to "2026-11-01" once testing
 * is done, and remove the dummy data (device DUMMY-TEST and the 01/10/2026 row in
 * hr_category_timings).
 */
export const ATTENDANCE_START = "2026-10-01";

export type PersonKind = "staff" | "worker";

/** One day of one person. */
export interface AttDay {
  date: string;
  /**
   * What the day counts as, in shares that add up to 1 — a half-day CL with the
   * other half worked is [{P, 0.5}, {CL, 0.5}]. Empty = outside their
   * employment, or a day still to come.
   */
  parts: DayPart[];
  /** The same before any correction — what punches and Time Off said. */
  calculated: DayPart[];
  corrected: { status: DayCode; reason: string } | null;
  firstIn: string | null;
  lastOut: string | null;
  lateMin: number;
  /** Minutes before Punch Out they left (0 when they stayed). */
  earlyMin: number;
  /** First In to last Out, in minutes (0 with no Out punch). */
  workedMin: number;
  /** The length of their shift that day, in minutes (null with no shift set). */
  shiftMin: number | null;
  /** What made the day irregular — set whenever they punched improperly, even once covered. */
  issues: PunchIssue[];
  /** What answered the issues, if anything ("permission", "on duty", "regularised", "leave"). */
  coveredBy: string | null;
  /** A Regularise for this date is raised and waiting on HOD / HR. */
  regulariseAsked: boolean;
  permissionMin: number;
  /** PERMISSION COMP-OFF minutes — extra hours spent, not permission (0849). */
  permCoMin: number;
  future: boolean;
  /** A day of their employment in this month — counted in Total Days even
   *  when still to come (the month is laid out from the calendar). */
  counted: boolean;
}

export interface AttTotals {
  totalDays: number;
  weekOff: number;
  holidays: number;
  workingDays: number;
  present: number;
  od: number;
  cl: number;
  el: number;
  sl: number;
  co: number;
  lop: number;
  absent: number;
  /** Days waiting on a permission or a Regularise request. */
  pending: number;
  /** Days of the month still to come (current month only). */
  upcoming: number;
  late: number;
  permissionMin: number;
  permCoMin: number;
  /** Present + OD + paid leave + week off + paid holidays. */
  paidDays: number;
  corrections: number;
}

export interface AttPerson {
  key: string;
  id: string;
  kind: PersonKind;
  code: string | null;
  name: string;
  biometricId: string | null;
  departmentId: string | null;
  departmentName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  designationName: string | null;
  totals: AttTotals;
  days: AttDay[];
}

export interface AttendanceSheet {
  month: string;
  kind: PersonKind;
  people: AttPerson[];
  departments: { id: string; name: string }[];
  categories: { id: string; name: string }[];
  /** False until 0848 is run — the sheet still calculates, corrections are off. */
  correctionsReady: boolean;
  capped: boolean;
  /** A card number on more than one record — its punches go to the first name only. */
  sharedCards: { card: string; names: string[] }[];
}

/**
 * A SHORT DAY — they were there for less than half their shift: came in after
 * the middle of it, left before the middle of it, or First In to last Out is
 * under half (user 2026-11-18: "they punch in at afternoon but they didn't
 * request leave … if HR marks it present it will be a full day"). HR's Mark
 * present suggests Half day for it; nothing is decided automatically.
 */
export function isShortDay(d: Pick<AttDay, "shiftMin" | "workedMin" | "lateMin" | "earlyMin" | "firstIn" | "lastOut">): boolean {
  // ONE PUNCH IS NOT A SHORT DAY: a lone 7:30 pm punch is nearly always a
  // forgotten morning punch, not an arrival at 7:30 (2026-11-18). Too little to tell.
  if (!d.shiftMin || !d.firstIn || !d.lastOut) return false;
  const half = d.shiftMin / 2;
  return d.lateMin >= half || d.earlyMin >= half || (d.workedMin > 0 && d.workedMin < half);
}

/** A person's counts over the days given — the month, or a From–To range of it. */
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
