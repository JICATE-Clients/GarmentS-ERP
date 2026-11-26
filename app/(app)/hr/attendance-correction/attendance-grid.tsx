"use client";

import type { ReactNode } from "react";
import { PaginationBar } from "@/components/ui/pagination";
import { PersonCell } from "@/components/ui/person-avatar";
import { Truncated } from "@/components/ui/truncated";
import { usePagination } from "@/lib/use-pagination";
import type { AttPerson } from "@/lib/hr/attendance-correction-types";
import { cn } from "@/lib/utils";
import { DayCell } from "./attendance-register";

/**
 * THE MONTH AS A REGISTER — what Attendance Correction opens on (user
 * 2026-11-17: "if I open this page, every name in a line with all this
 * attendance marking, and the total days somewhere"). One line per person,
 * the month's days across, its letter in each (P, A, WO …), and three totals at the
 * end — present, absent, paid. The counts that are the same for everyone
 * (total days, WO, HL, WD) are stated once above it, not repeated per row;
 * the rest of the counts are on the Totals view and in the Excel.
 *
 * A hand-written <table>, not DataTable: DataTable turns a row into a stacked
 * card on a phone, and 31 day cells as 31 card lines is no register. Pages
 * with the app's one Rows-per-page (usePagination).
 *
 * Width at 1366 (pane ≈ 985px): name 128 + 31 × 24 + 4 × 28 = 984.
 */

const WEEKDAY = ["S", "M", "T", "W", "T", "F", "S"];

export function AttendanceGrid({
  people,
  month,
  fromDay,
  toDay,
  onOpen,
  onPending,
  empty,
}: {
  people: AttPerson[];
  month: string;
  /** The date filter's From / To, as days of the month (default: the whole month). */
  fromDay?: number;
  toDay?: number;
  onOpen: (p: AttPerson) => void;
  /** The PD count clicked — show that person's improper punches and why. */
  onPending?: (p: AttPerson) => void;
  empty: string;
}) {
  const pg = usePagination(people);
  // DEPARTMENT COLUMN, AS ON THE DASHBOARD (user 2026-11-24, screenshot 095743): the rows
  // arrive grouped by department (attendance-correction-service); the name is said once
  // per group with its head-count, and a firmer rule starts each group.
  const deptCount = new Map<string, number>();
  for (const p of people) deptCount.set(p.departmentName ?? "", (deptCount.get(p.departmentName ?? "") ?? 0) + 1);
  const [y, m] = month.split("-").map(Number);
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const first = Math.max(1, fromDay ?? 1);
  const last = Math.min(daysIn, toDay ?? daysIn);
  const days = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
  const dow = (d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

  if (!people.length) return <p className="rounded-control border border-border px-3 py-8 text-center text-sm text-muted-foreground">{empty}</p>;

  return (
    <div className="space-y-2">
      {/* responsive: exempt -- a register is the month's days across; read-only, it scrolls sideways on a phone with the name held at the left */}
      <div className="overflow-x-auto rounded-control border border-[var(--table-head-border)] bg-surface">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-[var(--table-head-bg)] text-[var(--table-head-fg)]">
              <th className="sticky left-0 z-[2] w-28 min-w-28 bg-[var(--table-head-bg)] px-2 py-1 text-left text-xs font-bold">DEPARTMENT</th>
              <th className="sticky left-28 z-[2] w-32 min-w-32 bg-[var(--table-head-bg)] px-2 py-1 text-left text-xs font-bold">NAME</th>
              {days.map((d) => (
                <th
                  key={d}
                  className={cn(
                    "w-6 min-w-6 border-l border-[var(--table-head-border)] py-1 text-center font-bold tabular-nums leading-tight",
                    dow(d) === 0 && "text-success",
                  )}
                >
                  {d}
                  <span className="block text-[9px] font-medium opacity-70">{WEEKDAY[dow(d)]}</span>
                </th>
              ))}
              <th className="w-7 border-l-2 border-[var(--table-head-border)] px-1 text-right font-bold text-success">P</th>
              <th className="w-7 border-l border-[var(--table-head-border)] px-1 text-right font-bold text-danger">A</th>
              <th className="w-7 border-l border-[var(--table-head-border)] px-1 text-right font-bold text-warning">PD</th>
              <th className="w-[2.25rem] border-l border-[var(--table-head-border)] px-1 text-right font-bold">PAID</th>
            </tr>
          </thead>
          <tbody>
            {pg.paged.map((p, i) => {
              const byDay = new Map(p.days.map((d) => [Number(d.date.slice(8)), d]));
              const t = p.totals;
              const dept = p.departmentName ?? "";
              const startsGroup = i === 0 || (pg.paged[i - 1]?.departmentName ?? "") !== dept;
              return (
                <tr
                  key={p.key}
                  className={cn("hover:bg-primary/5", startsGroup && i > 0 ? "border-t-2 border-[var(--table-head-border)]" : "border-t border-border")}
                >
                  <td className="sticky left-0 z-[1] w-28 min-w-28 max-w-28 bg-surface px-2 py-0.5 align-top">
                    {startsGroup && (
                      <span className="flex min-w-0 items-baseline gap-1.5 pt-1.5">
                        <Truncated text={dept || "No department"} touch={false} className="block min-w-0 text-xs font-bold" />
                        <span className="shrink-0 text-[10px] font-semibold text-muted-foreground">{deptCount.get(dept) ?? 0}</span>
                      </span>
                    )}
                  </td>
                  <td className="sticky left-28 z-[1] w-32 min-w-32 max-w-32 bg-surface px-1.5 py-0.5">
                    <button
                      type="button"
                      onClick={() => onOpen(p)}
                      aria-label={`Open ${p.name}'s days and history`}
                      className="block w-full text-left hover:underline"
                    >
                      <PersonCell name={p.name} person={p.key}>
                        <Truncated text={p.name} touch={false} className="block text-xs font-semibold" />
                      </PersonCell>
                    </button>
                  </td>
                  {(() => {
                    /* Days before joining (or after leaving) are ONE grey cell that
                       says so (user 2026-11-17, SAKILA.S joined 13/11: "why is this
                       empty") — a row of blanks read as missing attendance. */
                    const cells: ReactNode[] = [];
                    const notOurs = (d: number) => !byDay.get(d)?.counted;
                    const ddmm = (d: number) => `${String(d).padStart(2, "0")}/${month.slice(5)}`;
                    for (let i = 0; i < days.length; ) {
                      const d = days[i];
                      if (!notOurs(d)) {
                        cells.push(<DayCell key={d} d={byDay.get(d)} />);
                        i++;
                        continue;
                      }
                      let j = i;
                      while (j < days.length && notOurs(days[j])) j++;
                      const span = j - i;
                      const before = j < days.length; // a counted day follows → they had not joined yet
                      cells.push(
                        <td
                          key={`gap${d}`}
                          colSpan={span}
                          className="border-l border-border bg-muted-foreground/10 px-1 text-center text-[10px] italic text-muted-foreground"
                        >
                          {span >= 3 ? (before ? `Joined ${ddmm(days[j])}` : `Left ${ddmm(days[i - 1] ?? d)}`) : ""}
                        </td>,
                      );
                      i = j;
                    }
                    return cells;
                  })()}
                  <td className="border-l-2 border-border px-1 text-right font-semibold tabular-nums text-success">{n(t.present)}</td>
                  <td className="border-l border-border px-1 text-right font-semibold tabular-nums text-danger">{n(t.absent)}</td>
                  <td className="border-l border-border px-1 text-right font-semibold tabular-nums text-warning">
                    {t.pending ? (
                      <button
                        type="button"
                        className="underline decoration-dotted underline-offset-2 hover:decoration-solid"
                        title="Why these days are pending"
                        aria-label={`Why ${p.name}'s days are pending`}
                        onClick={() => onPending?.(p)}
                      >
                        {n(t.pending)}
                      </button>
                    ) : (
                      ""
                    )}
                  </td>
                  <td className="border-l border-border px-1 text-right font-bold tabular-nums">{n(t.paidDays)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <PaginationBar
        page={pg.page}
        pageCount={pg.pageCount}
        total={pg.total}
        pageSize={pg.pageSize}
        onPageChange={pg.setPage}
        onPageSizeChange={pg.setPageSize}
      />
    </div>
  );
}
