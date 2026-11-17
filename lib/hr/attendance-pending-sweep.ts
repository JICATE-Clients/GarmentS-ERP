import "server-only";
import { addDays, endOfMonth, today } from "@/lib/calendar";
import { fmtDate } from "@/lib/format";
import { notify } from "@/lib/notifications/notify";
import { getAttendanceSheet } from "./attendance-correction-service";
import { PUNCH_ISSUE_LABEL } from "./attendance-correction-types";

/**
 * THE MORNING PENDING ALERT (0852, user 2026-11-17: "for all employees their
 * own thing should show, and notify them"). Yesterday's PENDING days — a late
 * punch-in, an early punch-out or a missing punch with nothing applied — each
 * told to that person once (dedupe on person + date), with a link straight to
 * a Regularise for the date. Two days before the month closes, one reminder
 * per person still holding pending days, since a day still pending then
 * counts as absent.
 *
 * Staff only: workers have no login to be told on. Nothing is written but the
 * alerts themselves.
 */
export async function sweepAttendancePending(): Promise<{ told: number; reminded: number; error?: string }> {
  const t0 = today();
  const day = addDays(t0, -1);
  const month = day.slice(0, 7);
  let told = 0;
  let reminded = 0;
  try {
    const sheet = await getAttendanceSheet(month, "staff", undefined, { system: true });
    for (const p of sheet.people) {
      const d = p.days.find((x) => x.date === day);
      if (!d || !d.parts.some((x) => x.code === "PD")) continue;
      const id = await notify(
        "attendance.pending",
        { employeeIds: [p.id] },
        {
          title: `Your attendance on ${fmtDate(day)} is pending`,
          body: `You ${d.issues.map((i) => PUNCH_ISSUE_LABEL[i]).join(" and ")} with nothing applied. Regularise it, or it counts as absent when the month closes.`,
          href: `/hr/time-off/regularise?date=${day}`,
          type: "warning",
        },
        { dedupeKey: `${p.id}:${day}` },
      );
      if (id) told++;
    }

    // Two days before the month's last day: one reminder for what is still pending.
    const last = endOfMonth(`${t0.slice(0, 7)}-01`);
    if (addDays(last, -2) === t0) {
      const now = t0.slice(0, 7) === month ? sheet : await getAttendanceSheet(t0.slice(0, 7), "staff", undefined, { system: true });
      for (const p of now.people) {
        const n = p.totals.pending;
        if (!n) continue;
        const id = await notify(
          "attendance.pending",
          { employeeIds: [p.id] },
          {
            title: `${n} attendance day${n === 1 ? "" : "s"} still pending`,
            body: `Regularise ${n === 1 ? "it" : "them"} by ${fmtDate(last)} — a day still pending when the month closes counts as absent.`,
            href: "/hr/time-off/calendar",
            type: "warning",
          },
          { dedupeKey: `${p.id}:${t0.slice(0, 7)}:reminder` },
        );
        if (id) reminded++;
      }
    }
    return { told, reminded };
  } catch (e) {
    return { told, reminded, error: e instanceof Error ? e.message : String(e) };
  }
}
