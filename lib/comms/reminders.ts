/**
 * THE TIMES A PULSE REMINDER OFFERS (user 2026-11-23, artifact "Pulse: Message
 * reminders", option A). Client-safe and pure, with `now` passed in.
 *
 * INDIA TIME, WHATEVER THE DEVICE SAYS: "Tomorrow at 9:00 AM" is 9:00 AM IST,
 * so a phone whose clock is set to another zone still gets the time it read.
 */
const IST_MS = 5.5 * 60 * 60 * 1000;

function nineAm(now: Date, days: number): Date {
  const ist = new Date(now.getTime() + IST_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + days, 9, 0) - IST_MS);
}

/** Days to the next Monday in India: on a Monday itself, a week ahead. */
function daysToMonday(now: Date): number {
  const day = new Date(now.getTime() + IST_MS).getUTCDay();
  return (8 - day) % 7 || 7;
}

export const REMINDER_TIMES: { label: string; at: (now: Date) => Date }[] = [
  { label: "In 30 mins", at: (now) => new Date(now.getTime() + 30 * 60_000) },
  { label: "In 1 hour", at: (now) => new Date(now.getTime() + 60 * 60_000) },
  { label: "In 3 hours", at: (now) => new Date(now.getTime() + 180 * 60_000) },
  { label: "Tomorrow at 9:00 AM", at: (now) => nineAm(now, 1) },
  { label: "Monday at 9:00 AM", at: (now) => nineAm(now, daysToMonday(now)) },
];

/** A `datetime-local` value, read as India time. Null when it is not a date. */
export function customReminderTime(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const d = new Date(`${value}:00+05:30`);
  return isNaN(d.getTime()) ? null : d;
}

/** `now` as a `datetime-local` value in India time, for the field's minimum. */
export function reminderInputValue(now: Date): string {
  return new Date(now.getTime() + IST_MS).toISOString().slice(0, 16);
}
