/**
 * Attendance Correction (Time & Attendance) — the final attendance of a month,
 * one row per person (user 2026-11-16). Shared by the server service and the
 * screen, so nothing here may import server-only code.
 */

/** A day's code, as the sheet prints it and as a correction stores it (0848). */
export const DAY_CODES = ["P", "HD", "A", "OD", "CL", "EL", "SL", "CO", "LOP", "WO", "H"] as const;
export type DayCode = (typeof DAY_CODES)[number];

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
 */
export const ATTENDANCE_START = "2026-11-01";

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
}
