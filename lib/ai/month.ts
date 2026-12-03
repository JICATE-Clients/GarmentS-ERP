/**
 * Date helpers for the AI usage pages. Every date is the client's (IST), never the
 * server's UTC — a call at 02:00 IST belongs to that IST day.
 */

const IST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });

/** Today in IST, "YYYY-MM-DD". */
export function todayIst(): string {
  return IST_DAY.format(new Date());
}

export function currentMonthIst(): string {
  return todayIst().slice(0, 7);
}

export function parseMonth(raw: string | undefined): string {
  return raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) ? raw : currentMonthIst();
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** The last day of a "YYYY-MM" month, "YYYY-MM-DD". */
export function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 0));
  return `${month}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

/** A stored timestamp as IST wall-clock time with no offset, so `fmtDateTime` prints IST even on a UTC server. */
export function istClock(iso: string): string {
  return new Date(Date.parse(iso) + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 19);
}

/** "YYYY-MM-DD" ± days. */
export function shiftDay(day: string, by: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + by));
  return t.toISOString().slice(0, 10);
}

export function isDay(raw: string | undefined): raw is string {
  return !!raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(`${raw}T00:00:00Z`));
}

/** An inclusive IST date range as the [from, to) timestamps a query takes. */
export function istBounds(from: string, to: string): { from: string; to: string } {
  return { from: `${from}T00:00:00+05:30`, to: `${shiftDay(to, 1)}T00:00:00+05:30` };
}
