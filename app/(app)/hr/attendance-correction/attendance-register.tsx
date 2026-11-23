"use client";

import { useEffect, useState } from "react";
import { loadAttendanceHistory, type HistoryMonth } from "@/lib/hr/attendance-correction-actions";
import { codeText, DAY_CODE_LABEL, type AttDay, type DayCode, type PersonKind } from "@/lib/hr/attendance-correction-types";
import { cn } from "@/lib/utils";

/**
 * THE REGISTER — one person's whole attendance, a school register (user
 * 2026-11-17: "a + button … to slide open the attendance of the employee to
 * view by HOD, HR and all higher people, like a school attendance, from 1 to
 * 30 or 31 of every month, present P, absent A, OD, WO,
 * perm and all mentioned, their whole attendance history").
 *
 * One line per month, newest first; 1–31 across. A day reads exactly as the
 * sheet reads it (HR's corrections included). Read-only — a day is corrected
 * from the person's sheet (click the name).
 */

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

function monthLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
}
const hm = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ""}` : `${min}m`);

/** Every day is its LETTERS — P, A, WO, HL, OD … (user 2026-11-17: "instead
 *  of cross and tick mark, P and A for present, absent and everything"). */
export function Mark({ code }: { code: DayCode; half?: boolean }) {
  const cls =
    code === "PD"
      ? "rounded-sm bg-warning/20 px-0.5 text-warning"
      : code === "P"
      ? "text-success"
      : code === "A" || code === "LOP"
        ? "text-danger"
        : code === "WO"
          ? "text-success/80"
          : code === "H"
            ? "text-danger/80"
            : "text-primary";
  return (
    <span className={cn("font-bold leading-none", code === "P" || code === "A" ? "text-xs" : "text-[10px]", cls)} title={DAY_CODE_LABEL[code]}>
      {codeText(code)}
    </span>
  );
}

export function DayCell({ d }: { d: AttDay | undefined }) {
  if (!d) return <td className="border-l border-border bg-muted/40" />; // no such date this month
  // Before joining / after leaving: not a day of theirs — shaded, never a blank that reads as missing.
  if (!d.counted) return <td title={`${d.date.split("-").reverse().join("/")} · not employed yet / any more`} className="border-l border-border bg-muted" />;
  const perm = d.permissionMin + d.permCoMin;
  const title = [
    d.date.split("-").reverse().join("/"),
    d.parts.map((p) => DAY_CODE_LABEL[p.code] + (p.w < 1 ? " (½)" : "")).join(" + ") || (d.future ? "still to come" : "not employed"),
    d.firstIn ? `in ${d.firstIn}${d.lastOut ? `, out ${d.lastOut}` : ""}` : "",
    d.lateMin > 0 ? `late ${d.lateMin} min` : "",
    d.earlyMin > 0 ? `left ${d.earlyMin} min early` : "",
    d.issues.includes("missing") ? "a punch is missing" : "",
    d.coveredBy ? `covered by ${d.coveredBy}` : "",
    d.permissionMin ? `permission ${hm(d.permissionMin)}` : "",
    d.permCoMin ? `permission comp-off ${hm(d.permCoMin)}` : "",
    d.corrected ? `corrected by HR: ${d.corrected.reason}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const sunday = d.parts.some((p) => p.code === "WO");
  const late = d.lateMin > 0 && d.parts.some((p) => p.code === "P");
  return (
    <td
      title={title}
      className={cn(
        "relative h-8 border-l border-border p-0 text-center align-middle",
        sunday && "bg-success/10",
        d.parts.some((p) => p.code === "H") && "bg-danger/10",
      )}
    >
      {d.parts.length === 0 ? (
        <span className="text-muted-foreground/50">{d.future ? "" : "·"}</span>
      ) : d.parts.length === 1 ? (
        <Mark code={d.parts[0].code} />
      ) : (
        // a split day — P/CL, P/A …
        <span className="flex flex-col items-center gap-px">
          {d.parts.map((p, i) => (
            // LATE ON A SPLIT DAY sits beside its P, never under the cell (user 2026-11-23:
            // the bottom dot landed on the A of a P / A day).
            <span key={i} className="relative leading-none">
              <Mark code={p.code} />
              {late && p.code === "P" && (
                <span className="absolute -right-1.5 top-1/2 size-1 -translate-y-1/2 rounded-full bg-warning" aria-label="late" />
              )}
            </span>
          ))}
        </span>
      )}
      {perm > 0 && (
        <span className="absolute right-0.5 top-0 text-[8px] font-bold leading-none text-warning" aria-label="permission">
          {d.permCoMin && !d.permissionMin ? "PC" : "PR"}
        </span>
      )}
      {late && d.parts.length === 1 && (
        <span className="absolute bottom-0.5 left-1/2 size-1 -translate-x-1/2 rounded-full bg-warning" aria-label="late" />
      )}
    </td>
  );
}

export function AttendanceRegister({ kind, personId }: { kind: PersonKind; personId: string }) {
  const [months, setMonths] = useState<HistoryMonth[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    loadAttendanceHistory(kind, personId).then((r) => {
      if (!live) return;
      if (r.ok) setMonths(r.months);
      else setErr(r.error);
    });
    return () => {
      live = false;
    };
  }, [kind, personId]);

  if (err) return <p className="px-3 py-2 text-sm text-danger">{err}</p>;
  if (!months) return <p className="px-3 py-2 text-sm text-muted-foreground">Loading attendance…</p>;
  if (!months.length) return <p className="px-3 py-2 text-sm text-muted-foreground">No attendance counted yet.</p>;

  const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  return (
    <div className="space-y-2 px-1 py-2">
      {/* responsive: exempt -- a register is 31 days across; read-only, it scrolls sideways on a narrow screen */}
      <div className="overflow-x-auto rounded-control border border-border bg-surface">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-[var(--table-head-bg)] text-[var(--table-head-fg)]">
              <th className="sticky left-0 z-[1] bg-[var(--table-head-bg)] px-1.5 py-1.5 text-left font-bold">MONTH</th>
              {DAYS.map((d) => (
                <th key={d} className="w-6 min-w-6 border-l border-[var(--table-head-border)] py-1.5 text-center font-bold tabular-nums">
                  {d}
                </th>
              ))}
              {["P", "A", "PD", "LV", "LOP", "PAID"].map((h) => (
                <th key={h} className="border-l border-[var(--table-head-border)] px-1 py-1.5 text-right font-bold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map((m) => {
              const byDay = new Map(m.days.map((d) => [Number(d.date.slice(8)), d]));
              const t = m.totals;
              return (
                <tr key={m.month} className="border-t border-border">
                  <td className="sticky left-0 z-[1] whitespace-nowrap bg-surface px-1.5 font-semibold">{monthLabel(m.month)}</td>
                  {DAYS.map((d) => (
                    <DayCell key={d} d={byDay.get(d)} />
                  ))}
                  <td className="border-l border-border px-1 text-right font-semibold tabular-nums text-success">{n(t.present)}</td>
                  <td className="border-l border-border px-1 text-right font-semibold tabular-nums text-danger">{n(t.absent)}</td>
                  <td className="border-l border-border px-1 text-right font-semibold tabular-nums text-warning">{n(t.pending)}</td>
                  <td className="border-l border-border px-1 text-right tabular-nums text-primary">{n(t.cl + t.el + t.sl + t.co)}</td>
                  <td className="border-l border-border px-1 text-right tabular-nums text-danger">{n(t.lop)}</td>
                  <td className="border-l border-border px-1 text-right font-bold tabular-nums">{n(t.paidDays)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span>
          <b className="text-success">P</b> present · <b className="text-danger">A</b> absent · <b className="text-warning">PD</b> pending (late, early or a missing punch, nothing applied — A at month end) · WO week off · HL holiday · OD on duty · CL / EL / SL / CO leave · LOP loss of pay · HD half day shown as two marks</span>
        <span>
          <b className="text-warning">PR</b> permission · <b className="text-warning">PC</b> permission comp-off ·{" "}
          <span className="inline-block size-1.5 rounded-full bg-warning align-middle" /> late · hover a day for times
        </span>
      </p>
    </div>
  );
}
