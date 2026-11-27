"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldRow } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Sheet, type SheetOrigin } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { fmtDate } from "@/lib/format";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { cn } from "@/lib/utils";
import { removeCalendarHoliday, saveCalendarHoliday } from "@/lib/hr/calendar-actions";
import { HOLIDAY_CATEGORIES, type HolidayCategory } from "@/lib/masters/holiday-types";
import { codeText, DAY_CODE_LABEL, type AttDay, type AttTotals, type DayCode } from "@/lib/hr/attendance-correction-types";

/** A day code's badge colours — the same reading as Attendance Correction. */
function badgeClass(code: DayCode): string {
  if (code === "PD") return "bg-warning/20 text-warning";
  if (code === "P") return "bg-success/15 text-success";
  if (code === "A" || code === "LOP") return "bg-danger/15 text-danger";
  if (code === "WO") return "bg-success/15 text-success";
  if (code === "H") return "bg-danger/15 text-danger";
  return "bg-primary/15 text-primary"; // OD, CL, EL, SL, CO
}

/** The employee's month in one line of tiles, above their calendar. */
export function MyMonthSummary({ totals: t }: { totals: AttTotals }) {
  const tiles: [string, number, string][] = [
    ["Present", t.present, "text-success"],
    ["On duty", t.od, "text-primary"],
    ["Leave", t.cl + t.el + t.sl + t.co, "text-primary"],
    ["LOP", t.lop, "text-danger"],
    ["Absent", t.absent, "text-danger"],
    ["Pending", t.pending, "text-warning"],
    ["Late", t.late, "text-warning"],
    ["Paid days", t.paidDays, "text-foreground"],
  ];
  const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
  return (
    <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
      {tiles.map(([label, v, cls]) => (
        <div key={label} className="rounded-control border border-border px-2 py-1.5">
          <div className="text-[11px] text-muted-foreground">{label}</div>
          <div className={cn("text-lg font-semibold tabular-nums", cls)}>{n(v)}</div>
        </div>
      ))}
    </div>
  );
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export interface CalHoliday {
  id: string;
  name: string;
  category: HolidayCategory | null;
  holiday_date: string;
  end_date: string | null;
}

type Draft = {
  id: string | null;
  date: string;
  endDate: string;
  name: string;
  category: HolidayCategory | "";
};

/**
 * The COMMON calendar (user 2026-11-16: "no employees leave or anything should
 * show in this calendar … no employees should involve here"): the company's
 * days only — HL on a holiday, WO on a Sunday. Click a day to mark it a holiday
 * or to change / remove one. A holiday is always PAID ("hl is … a govt holiday,
 * then how can it be lop"), so there is no LOP choice.
 */
export function CalendarGrid({
  cells,
  holidays,
  today,
  canEdit,
  myDays = null,
}: {
  cells: { date: string | null }[];
  holidays: CalHoliday[];
  today: string;
  canEdit: boolean;
  /** The signed-in employee's own days — each day then shows THEIR answer. */
  myDays?: AttDay[] | null;
}) {
  const myDay = new Map((myDays ?? []).map((d) => [d.date, d]));
  const router = useRouter();
  const { success, error } = useToast();
  const [busy, start] = useTransition();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [origin, setOrigin] = useState<SheetOrigin | undefined>();
  const [dirty, setDirty] = useState(false);
  useUnsavedGuard((!!draft && dirty) || busy);

  const holidayOn = (d: string) => holidays.find((h) => h.holiday_date <= d && (h.end_date ?? h.holiday_date) >= d);

  const open = (date: string, rect: DOMRect) => {
    if (!canEdit) return;
    const h = holidayOn(date);
    setOrigin(rect);
    setDirty(false);
    setDraft(
      h
        ? {
            id: h.id,
            date: h.holiday_date,
            endDate: h.end_date ?? "",
            name: h.name,
            category: h.category ?? "",
          }
        : { id: null, date, endDate: "", name: "", category: "Festival" },
    );
  };
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setDraft((d) => (d ? { ...d, [k]: v } : d));
    setDirty(true);
  };

  const save = () =>
    draft &&
    start(async () => {
      const r = await saveCalendarHoliday({
        id: draft.id,
        date: draft.date,
        endDate: draft.endDate || null,
        name: draft.name,
        category: draft.category || null,
      });
      if (!r.ok) return error(r.error);
      success(`${draft.name.trim().toUpperCase()} saved`);
      setDraft(null);
      router.refresh();
    });
  const remove = () =>
    draft?.id &&
    start(async () => {
      const r = await removeCalendarHoliday(draft.id as string);
      if (!r.ok) return error(r.error);
      success("Holiday removed - it is a working day again");
      setDraft(null);
      router.refresh();
    });

  return (
    <>
      {/* responsive: exempt -- a calendar is seven weekdays; a day is ~50px on a 375px phone and holds a date and dots */}
      <div className="grid grid-cols-7 overflow-hidden rounded-lg border border-border">
        {WEEKDAYS.map((w) => (
          <div
            key={w}
            className={cn(
              "border-b border-[var(--table-head-border)] bg-[var(--table-head-bg)] px-1 py-2 text-center text-[11px] font-bold uppercase tracking-wide md:px-2 md:text-left md:text-xs",
              w === "Sun" ? "text-success" : "text-[var(--table-head-fg)]",
            )}
          >
            {w}
          </div>
        ))}
        {cells.map((c, i) => {
          if (!c.date) return <div key={i} className="min-h-12 border-b border-r border-border bg-muted/20 md:min-h-24" />;
          const date = c.date;
          const h = holidayOn(date);
          const sunday = i % 7 === 6;
          // SUNDAY WINS (user 2026-11-16): a holiday on a Sunday is still WO —
          // the same answer Attendance Correction counts. Its name still shows.
          const hl = !!h && !sunday;
          return (
            <div
              key={date}
              role={canEdit ? "button" : undefined}
              tabIndex={canEdit ? 0 : undefined}
              aria-label={canEdit ? `${fmtDate(date)}${h ? ` - ${h.name}` : ""}: mark or change a holiday` : undefined}
              onClick={(e) => open(date, e.currentTarget.getBoundingClientRect())}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  open(date, e.currentTarget.getBoundingClientRect());
                }
              }}
              className={cn(
                "min-h-12 min-w-0 border-b border-r border-border p-1 md:min-h-24 md:p-1.5",
                sunday && "bg-success/10",
                hl && "bg-danger/10",
                canEdit && "cursor-pointer hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-primary",
                date === today && "ring-2 ring-inset ring-primary/40",
              )}
            >
              <div className="flex items-baseline justify-between gap-1">
                <span className={cn("text-xs font-semibold tabular-nums", date === today && "text-primary", hl && "text-danger")}>
                  {Number(date.slice(8))}
                </span>
                {h && (
                  <span className={cn("hidden truncate text-[10px] font-semibold md:inline", hl ? "text-danger" : "text-success")} title={h.name}>
                    {h.name}
                  </span>
                )}
              </div>
              {(() => {
                const mine = myDays ? myDay.get(date) : undefined;
                // An employee's own day: their code(s), and on a laptop the times.
                if (mine && mine.parts.length) {
                  return (
                    <>
                      <span className="mt-1 flex flex-wrap gap-0.5">
                        {mine.parts.map((pt, k) => (
                          <span
                            key={k}
                            title={DAY_CODE_LABEL[pt.code] + (pt.w < 1 ? " (half day)" : "")}
                            className={cn("inline-block rounded px-1 text-[10px] font-bold md:text-xs", badgeClass(pt.code))}
                          >
                            {codeText(pt.code)}
                            {pt.w < 1 ? "½" : ""}
                          </span>
                        ))}
                      </span>
                      {mine.parts.some((pt) => pt.code === "PD") && (
                        // Pending: explain it (0852). A link, so it works without edit rights.
                        <a
                          href={`/hr/time-off/regularise?date=${date}`}
                          className="mt-0.5 block text-[10px] font-semibold text-warning underline"
                        >
                          Regularise
                        </a>
                      )}
                      {/* PUNCH IN / PUNCH OUT, PLAINLY (user 2026-11-27: "in their calendar there
                          should be their punch in punch out timing"). Was one 10px grey line, laptop
                          only — on a phone it did not exist. Now In and Out each on their own line,
                          on every screen; a missing Out says so, since that is what makes a day PD. */}
                      {mine.firstIn && (
                        <span className="mt-1 block space-y-0.5 text-[10px] leading-tight tabular-nums md:text-xs">
                          <span className="block">
                            <span className="text-muted-foreground">In </span>
                            <span className={cn("font-semibold", mine.lateMin > 0 ? "text-warning" : "text-foreground")}>
                              {mine.firstIn}
                            </span>
                          </span>
                          <span className="block">
                            <span className="text-muted-foreground">Out </span>
                            {mine.lastOut ? (
                              <span className={cn("font-semibold", mine.earlyMin > 0 ? "text-warning" : "text-foreground")}>
                                {mine.lastOut}
                              </span>
                            ) : (
                              <span className="font-semibold text-danger">—</span>
                            )}
                          </span>
                        </span>
                      )}
                    </>
                  );
                }
                return (
                  <>
                    {sunday && (
                      <span className="mt-1 inline-block rounded bg-success/15 px-1 text-[10px] font-bold text-success md:text-xs">WO</span>
                    )}
                    {hl && <span className="mt-1 inline-block rounded bg-danger/15 px-1 text-[10px] font-bold text-danger md:text-xs">HL</span>}
                  </>
                );
              })()}
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        <span className="mr-1 inline-block size-2.5 rounded-sm bg-danger/30 align-middle" /> HL holiday (paid)
        <span className="ml-3 mr-1 inline-block size-2.5 rounded-sm bg-success/30 align-middle" /> WO week off (Sunday - a holiday on a Sunday stays WO)
        {myDays && " · P present · A absent · PD pending - late, early or a missing punch: regularise it before the month ends or it counts as absent · CL / EL / SL / CO leave · OD on duty · LOP loss of pay · In / Out your first and last punch (amber = late in or early out, red — = no out punch)"}
        {canEdit && " · Click a day to mark it a holiday, or to change or remove one."}
      </p>

      <Sheet
        open={!!draft}
        onClose={() => setDraft(null)}
        size="sm"
        alignToPane
        origin={origin}
        title={draft?.id ? "Holiday" : `Mark ${draft ? fmtDate(draft.date) : ""} as a holiday`}
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {draft?.id && (
              <Button variant="outline" disabled={busy} onClick={remove} className="mr-auto">
                Remove holiday
              </Button>
            )}
            <Button variant="outline" disabled={busy} onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button disabled={busy || !draft?.name.trim()} onClick={save}>
              {busy ? "Saving…" : "Save"}
            </Button>
          </div>
        }
      >
        {draft && (
          <div className="space-y-4">
            <Field label="Holiday name" required>
              <Input value={draft.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. DEEPAVALI" />
            </Field>
            <FieldRow>
              <Field label="From" w="code" required>
                <Input
                  type="date"
                  value={draft.date}
                  onChange={(e) => {
                    const v = e.target.value;
                    setDraft((d) => (d ? { ...d, date: v, endDate: d.endDate && d.endDate < v ? "" : d.endDate } : d));
                    setDirty(true);
                  }}
                />
              </Field>
              <Field label="To (for more than one day)" w="code">
                <Input type="date" min={draft.date} value={draft.endDate} onChange={(e) => set("endDate", e.target.value)} />
              </Field>
            </FieldRow>
            <Field label="Category">
              <Select value={draft.category} onChange={(e) => set("category", e.target.value as HolidayCategory | "")}>
                <option value="">—</option>
                {HOLIDAY_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </Field>
            <p className="text-xs text-muted-foreground">
              A paid holiday for everyone. Counted at once on Attendance (HL) and skipped when leave days are counted.
            </p>
          </div>
        )}
      </Sheet>
    </>
  );
}

