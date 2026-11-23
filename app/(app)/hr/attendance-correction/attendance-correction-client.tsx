"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft, Info, Pencil } from "lucide-react";
import { useDeferredValue, useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Field, FieldRow } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { PersonCell } from "@/components/ui/person-avatar";
import { Select } from "@/components/ui/select";
import { Sheet } from "@/components/ui/sheet";
import { ToggleGroup } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { fmtDate } from "@/lib/format";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { clearAttendanceCorrection, saveAttendanceCorrection } from "@/lib/hr/attendance-correction-actions";
import {
  ATTENDANCE_START,
  isShortDay,
  DAY_CODES,
  DAY_CODE_LABEL,
  partsLabel,
  codeText,
  type AttDay,
  type AttPerson,
  type AttendanceSheet,
  type DayCode,
  totalsOf,
  type PersonKind,
} from "@/lib/hr/attendance-correction-types";
import { MovementDownload } from "../movement-register/movement-download";
import { AttendanceRegister } from "./attendance-register";
import { AttendanceGrid } from "./attendance-grid";
import { ImproperPunches } from "./improper-punches";

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const weekday = (d: string) => WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()];
/** 0.5 days print as ".5"; whole days as integers. */
const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const hm = (min: number) => (min ? `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}` : "");
const monthName = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });


/**
 * THE FILTERS RUN IN THE BROWSER, the month and side on the server — the
 * Daily Movement Register's split (that file says why). The month and the
 * Staff / Workers switch change what has to be calculated; department,
 * category and search only narrow rows already on the page.
 */
export function AttendanceCorrectionClient({
  sheet,
  thisMonth,
  canEdit,
  initial,
}: {
  sheet: AttendanceSheet;
  thisMonth: string;
  canEdit: boolean;
  initial: { dept: string; q: string };
}) {
  const router = useRouter();
  const [loading, startTransition] = useTransition();
  const [dept, setDept] = useState(initial.dept);
  const [q, setQ] = useState(initial.q);
  const [openKey, setOpenKey] = useState<string | null>(null);
  // IN THE PAGE, NOT A POP-UP (user 2026-11-18: "it should be in the page itself").
  // Opening a person pushes a history entry, so the phone's back gesture and the
  // browser's Back return to the list instead of leaving Attendance.
  const openPerson = (key: string) => {
    window.history.pushState({ attPerson: key }, "", window.location.href);
    setOpenKey(key);
  };
  const closePerson = () => {
    if ((window.history.state as { attPerson?: string } | null)?.attPerson) window.history.back();
    else setOpenKey(null);
  };
  useEffect(() => {
    const onPop = () => setOpenKey(null);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // The page opens on the REGISTER (user 2026-11-17: "every name in a line with
  // all the attendance marking"); Totals is the full count table it replaced.
  // Improper punches (user 2026-11-17): why a day is PENDING, one line per improper punch.
  const [view, setView] = useState<"register" | "improper" | "totals">("register");
  const search = useDeferredValue(q.trim().toLowerCase());

  const url = (p: { month: string; kind: PersonKind; dept: string; q: string }) => {
    const u = new URLSearchParams({ month: p.month, kind: p.kind });
    if (p.dept) u.set("dept", p.dept);
    if (p.q.trim()) u.set("q", p.q.trim());
    return `/hr/attendance-correction?${u}`;
  };
  const here = { month: sheet.month, kind: sheet.kind, dept, q };
  const mirror = (patch: Partial<typeof here>) => window.history.replaceState(null, "", url({ ...here, ...patch }));
  const go = (patch: Partial<typeof here>) => startTransition(() => router.replace(url({ ...here, ...patch }), { scroll: false }));

  // DATE FILTER (user 2026-11-23): From – To inside one month. Changing From to
  // another month loads that month; To is held to the same month. The register,
  // the totals, Improper punches and the Excel all follow the chosen days.
  const monthEnd = (m: string) => {
    const [yy, mm] = m.split("-").map(Number);
    return `${m}-${String(new Date(Date.UTC(yy, mm, 0)).getUTCDate()).padStart(2, "0")}`;
  };
  const firstDay = sheet.month === ATTENDANCE_START.slice(0, 7) ? ATTENDANCE_START : `${sheet.month}-01`;
  const lastDay = monthEnd(sheet.month);
  const [range, setRange] = useState<{ month: string; from: string; to: string }>({ month: "", from: "", to: "" });
  const from = range.month === sheet.month && range.from ? range.from : firstDay;
  const to = range.month === sheet.month && range.to ? range.to : lastDay;
  const ranged = from > firstDay || to < lastDay;
  const inRange = (p: AttPerson): AttPerson => {
    if (!ranged) return p;
    const days = p.days.filter((d) => d.date >= from && d.date <= to);
    return { ...p, days, totals: totalsOf(days) };
  };
  const pickFrom = (v: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || v < ATTENDANCE_START) return;
    const m = v.slice(0, 7);
    const keepTo = to.slice(0, 7) === m && to >= v ? to : monthEnd(m);
    setRange({ month: m, from: v, to: keepTo });
    if (m !== sheet.month) go({ month: m });
  };
  const pickTo = (v: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
    setRange({ month: sheet.month, from, to: v < from ? from : v > lastDay ? lastDay : v });
  };

  const activeDept = sheet.departments.some((d) => d.id === dept) ? dept : "";
  const rows = sheet.people.map(inRange).filter(
    (p) =>
      (!activeDept || p.departmentId === activeDept) &&
      (!search || [p.name, p.code, p.biometricId].some((v) => v?.toLowerCase().includes(search))),
  );
  const open = sheet.people.find((p) => p.key === openKey) ?? null;
  // Days still waiting (pending, or a regularise raised) — the count on the switch.
  const improperCount = rows.reduce(
    (n, p) => n + p.days.filter((d) => d.parts.some((x) => x.code === "PD")).length,
    0,
  );

  const num = (header: string, pick: (p: AttPerson) => number, cls?: string): Column<AttPerson> => ({
    header,
    align: "right",
    cell: (p) => {
      const v = pick(p);
      return <span className={`tabular-nums ${v ? (cls ?? "") : "text-muted-foreground"}`}>{n(v)}</span>;
    },
  });
  const columns: Column<AttPerson>[] = [
    // ID, department and the correction count ride under the name (user
    // 2026-11-16: no sideways scroll) — 18 columns did not fit a 1366 laptop.
    {
      header: "Name",
      // A set width, so the spare width of a full-width listing goes to the
      // figures rather than the name (user 2026-11-16: "reduce the width").
      className: "w-48",
      cell: (p) => (
        <button
          type="button"
          className="text-left hover:underline"
          aria-label={`Open ${p.name}'s days`}
          onClick={() => openPerson(p.key)}
        >
          <PersonCell name={p.name} person={p.key}>
            <span className="block text-sm font-medium">{p.name}</span>
            <span className="block text-xs text-muted-foreground">
              {p.departmentName || "—"}
              {p.totals.corrections ? (
                <span className="text-warning">
                  {" · "}
                  {p.totals.corrections} corrected
                </span>
              ) : null}
            </span>
          </PersonCell>
        </button>
      ),
    },
    { ...num("Total Days", (p) => p.totals.totalDays), className: "w-14 whitespace-normal leading-tight" }, // header wraps to two lines (user 2026-11-16)
    num("WO", (p) => p.totals.weekOff),
    num("HL", (p) => p.totals.holidays),
    num("WD", (p) => p.totals.workingDays, "font-medium"),
    num("P", (p) => p.totals.present, "text-success font-medium"),
    num("OD", (p) => p.totals.od, "text-primary"),
    num("CL", (p) => p.totals.cl, "text-primary"),
    num("EL", (p) => p.totals.el, "text-primary"),
    num("SL", (p) => p.totals.sl, "text-primary"),
    num("CO", (p) => p.totals.co, "text-primary"),
    num("LOP", (p) => p.totals.lop, "text-danger"),
    num("A", (p) => p.totals.absent, "text-danger font-medium"),
    num("PD", (p) => p.totals.pending, "text-warning font-medium"),
    num("Late", (p) => p.totals.late, "text-warning"),
    // 0 rather than "—" for no permission, and narrow (user 2026-11-16: "make
    // it perm and perm comp also 0 0 not - and reduce the width").
    {
      header: "Perm",
      align: "right",
      className: "w-12",
      cell: (p) => <span className={`tabular-nums ${p.totals.permissionMin ? "" : "text-muted-foreground"}`}>{hm(p.totals.permissionMin) || "0"}</span>,
    },
    {
      header: "Perm CO",
      align: "right",
      className: "w-12 whitespace-normal leading-tight",
      cell: (p) => <span className={`tabular-nums ${p.totals.permCoMin ? "" : "text-muted-foreground"}`}>{hm(p.totals.permCoMin) || "0"}</span>,
    },
    num("Paid", (p) => p.totals.paidDays, "font-semibold"),
  ];

  // The Excel spells the short headers out — it travels without the legend.
  const sheetHeaders = [
    sheet.kind === "staff" ? "Staff ID" : "Worker ID", "Name", "Department", "Total Days", "Week Off", "Holidays",
    "Working Days", "Present", "OD", "CL", "EL", "SL", "Comp Off", "LOP", "Absent", "Pending", "Late", "Permission (h:mm)", "Permission Comp-off (h:mm)", "Paid Days",
  ];
  const sheetRows = rows.map((p) => [
    p.code ?? "",
    p.name,
    p.departmentName ?? "",
    ...[
      p.totals.totalDays, p.totals.weekOff, p.totals.holidays, p.totals.workingDays, p.totals.present, p.totals.od,
      p.totals.cl, p.totals.el, p.totals.sl, p.totals.co, p.totals.lop, p.totals.absent, p.totals.pending, p.totals.late,
    ].map(n),
    hm(p.totals.permissionMin),
    hm(p.totals.permCoMin),
    n(p.totals.paidDays),
  ]);
  const sideLabel = sheet.kind === "staff" ? "Staff" : "Workers";

  return (
    <div className="space-y-4">
      <PageHeader
        title="Attendance"
        description="The month's final attendance per person — present, on duty, leave and loss of pay, counted from the punches and approved Time Off."
        // NO EMPTY BAND ABOVE THE FILTERS (user 2026-11-16: "fix this space,
        // move everything a little bit up"). The header row held only Back and
        // Download; Download now ends the filter row, and the tab's ✕ / Esc go back.
        back={false}
      />
      <FieldRow>
        <ToggleGroup<PersonKind>
          label="Staff or workers"
          role="tablist"
          value={sheet.kind}
          onChange={(k) => go({ kind: k, dept: "" })}
          options={[
            { value: "staff", label: "Staff" },
            { value: "worker", label: "Workers" },
          ]}
        />
        <Field label="From" w="code">
          <Input type="date" value={from} min={ATTENDANCE_START} max={monthEnd(thisMonth)} onChange={(e) => pickFrom(e.target.value)} />
        </Field>
        <Field label="To" w="code">
          <Input type="date" value={to} min={from} max={lastDay} onChange={(e) => pickTo(e.target.value)} />
        </Field>
        <Field label="Department" w="term">
          <Select
            value={activeDept}
            onChange={(e) => {
              setDept(e.target.value);
              mirror({ dept: e.target.value });
            }}
          >
            <option value="">All departments</option>
            {sheet.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Search" w="term">
          <Input
            type="search"
            placeholder="Name, ID or card no"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              mirror({ q: e.target.value });
            }}
          />
        </Field>
        <div className="ml-auto self-end">
          <MovementDownload
            title={ranged ? `Attendance ${sideLabel} ${fmtDate(from)} to ${fmtDate(to)}` : `Attendance ${sideLabel} ${monthName(sheet.month)}`}
            headers={sheetHeaders}
            rows={sheetRows}
          />
        </div>
      </FieldRow>
      {!sheet.correctionsReady && (
        <p className="text-sm text-warning">
          Corrections are off until migration 0848 is run — the totals below are as calculated.
        </p>
      )}
      {sheet.sharedCards.map((c) => (
        <p key={c.card} className="rounded-control border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">
          Card number {c.card} is on {c.names.length} records — {c.names.join(", ")}. Its punches are counted for {c.names[0]} only, so the others read absent. Correct the card
          number on the wrong record (People ▸ Staff / Workers).
        </p>
      ))}
      {sheet.capped && (
        <p className="text-sm text-warning">This month holds more punches than one read can carry; some days may be missing.</p>
      )}
      {!open && (
      <>
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup<"register" | "improper" | "totals">
          label="View"
          value={view}
          onChange={setView}
          options={[
            { value: "register", label: "Register" },
            {
              value: "improper",
              label: `Improper punches${improperCount ? ` (${improperCount})` : ""}`,
            },
            { value: "totals", label: "Totals" },
          ]}
        />
        <AttendanceKey firstMonth={sheet.month === ATTENDANCE_START.slice(0, 7)} />
      </div>
      <div className={loading ? "opacity-60 transition-opacity" : undefined}>
        {view === "register" ? (
          <AttendanceGrid
            people={rows}
            month={sheet.month}
            fromDay={Number(from.slice(8))}
            toDay={Number(to.slice(8))}
            onOpen={(p) => openPerson(p.key)}
            onPending={(p) => {
              // A person's PD count → their improper punches, and why.
              setQ(p.name);
              mirror({ q: p.name });
              setView("improper");
            }}
            empty={`No ${sideLabel.toLowerCase()} for this selection.`}
          />
        ) : view === "improper" ? (
          <ImproperPunches
            people={rows}
            onOpen={(p) => openPerson(p.key)}
            canEdit={canEdit && sheet.correctionsReady}
            onSaved={() => startTransition(() => router.refresh())}
          />
        ) : (
          <DataTable
            columns={columns}
            rows={rows}
            getKey={(p) => p.key}
            gridLines
            dense="spacing"
            empty={`No ${sideLabel.toLowerCase()} for this selection.`}
          />
        )}
      </div>
      </>
      )}
      {open && (
        <PersonDays
          person={open}
          month={sheet.month}
          canEdit={canEdit && sheet.correctionsReady}
          onClose={closePerson}
          onSaved={() => startTransition(() => router.refresh())}
        />
      )}
    </div>
  );
}

/** HOW EACH KIND OF DAY LOOKS (user 2026-11-18: "everything looks the same … while
 *  seeing it we should know everything clearly"): its own badge colour and word,
 *  a bar down the left edge, and a faint tint on the row. Present green, absent red,
 *  pending amber, leave blue, on duty teal, holiday violet, week off slate. */
type Look = { badge: string; bar: string; row: string; word: string };
const DAY_LOOK: Record<DayCode, Look> = {
  P: { badge: "bg-success/15 text-success", bar: "bg-success", row: "", word: "Present" },
  HD: { badge: "bg-warning/15 text-warning", bar: "bg-warning", row: "bg-warning/5", word: "Half day" },
  A: { badge: "bg-danger/15 text-danger", bar: "bg-danger", row: "bg-danger/5", word: "Absent" },
  LOP: { badge: "bg-danger/15 text-danger", bar: "bg-danger", row: "bg-danger/5", word: "Loss of pay" },
  PD: { badge: "bg-warning/20 text-warning", bar: "bg-warning", row: "bg-warning/5", word: "Pending" },
  OD: { badge: "bg-accent/15 text-accent", bar: "bg-accent", row: "bg-accent/5", word: "On duty" },
  CL: { badge: "bg-info/15 text-info", bar: "bg-info", row: "bg-info/5", word: "Casual lv" },
  EL: { badge: "bg-info/15 text-info", bar: "bg-info", row: "bg-info/5", word: "Earned lv" },
  SL: { badge: "bg-info/15 text-info", bar: "bg-info", row: "bg-info/5", word: "Sick lv" },
  CO: { badge: "bg-info/15 text-info", bar: "bg-info", row: "bg-info/5", word: "Comp off" },
  WO: { badge: "bg-slate-500/15 text-slate-600 dark:text-slate-300", bar: "bg-slate-300 dark:bg-slate-600", row: "bg-slate-500/5", word: "Week off" },
  H: { badge: "bg-violet-500/15 text-violet-700 dark:text-violet-300", bar: "bg-violet-400", row: "bg-violet-500/5", word: "Holiday" },
};
/** Two halves (P + A, P + CL …). */
const SPLIT_LOOK: Look = { badge: "bg-warning/15 text-warning", bar: "bg-warning", row: "bg-warning/5", word: "Half day" };
const FUTURE_LOOK: Look = { badge: "bg-surface-muted text-muted-foreground", bar: "bg-transparent", row: "", word: "" };

/** A small flag under the times — late, early, missing, covered, corrected. */
function Tag({ tone, children }: { tone: "warning" | "danger" | "success" | "info" | "hr"; children: React.ReactNode }) {
  const cls = {
    warning: "bg-warning/15 text-warning",
    danger: "bg-danger/15 text-danger",
    success: "bg-success/15 text-success",
    info: "bg-info/15 text-info",
    hr: "border border-warning/50 bg-surface text-warning",
  }[tone];
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}>{children}</span>;
}

/** One person's month, day by day — where a day is corrected.
 *
 * DAY CARDS, NOT A TABLE (user 2026-11-18: "improve this ui … make it more
 * convenient, mobile friendly"). Nine columns did not fit a phone and spread a
 * day's story across a laptop. Each day is now one row that reads left to
 * right — the date, the mark, the times, why — and wraps on a phone instead of
 * scrolling. The correction opens under the day it changes. */
function PersonDays({
  person,
  month,
  canEdit,
  onClose,
  onSaved,
}: {
  person: AttPerson;
  month: string;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { success, error } = useToast();
  const [busy, startBusy] = useTransition();
  const [edit, setEdit] = useState<{ date: string; status: DayCode; reason: string } | null>(null);
  // "attention" = only the days that are not a plain P / WO / HL.
  const [only, setOnly] = useState<"all" | "attention">("all");
  useUnsavedGuard(!!edit || busy);
  // Land at the top of the person, whichever pane is the one that scrolls.
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    top.current?.scrollIntoView({ block: "start" });
  }, [person.key]);

  const save = () => {
    if (!edit) return;
    startBusy(async () => {
      const r = await saveAttendanceCorrection({ kind: person.kind, personId: person.id, ...edit });
      if (!r.ok) return error(r.error);
      success(`${fmtDate(edit.date)} corrected to ${DAY_CODE_LABEL[edit.status]}.`);
      setEdit(null);
      onSaved();
    });
  };
  const clear = (date: string) =>
    startBusy(async () => {
      const r = await clearAttendanceCorrection({ kind: person.kind, personId: person.id, date });
      if (!r.ok) return error(r.error);
      success(`${fmtDate(date)} is back to the calculated day.`);
      setEdit(null);
      onSaved();
    });

  const t = person.totals;
  const days = person.days.filter((d) => d.calculated.length || d.future);
  const needsLook = (d: AttDay) =>
    !!d.corrected || d.issues.length > 0 || d.parts.some((p) => !["P", "WO", "H"].includes(p.code));
  const shown = only === "attention" ? days.filter(needsLook) : days;

  const chips: { label: string; v: number; cls: string }[] = [
    { label: "Present", v: t.present, cls: "bg-success/10 text-success" },
    { label: "Absent", v: t.absent, cls: "bg-danger/10 text-danger" },
    { label: "Pending", v: t.pending, cls: "bg-warning/15 text-warning" },
    { label: "Leave", v: t.cl + t.el + t.sl + t.co, cls: "bg-primary/10 text-primary" },
    { label: "On duty", v: t.od, cls: "bg-primary/10 text-primary" },
    { label: "LOP", v: t.lop, cls: "bg-danger/10 text-danger" },
  ];


  return (
    <section ref={top} className="scroll-mt-4 space-y-3" aria-label={`${person.name} — attendance`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border pb-2">
        <button type="button" onClick={onClose} className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
          <ArrowLeft className="size-4" aria-hidden />
          All employees
        </button>
        <h2 className="text-lg font-semibold">{person.name}</h2>
      </div>
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {person.code ? `${person.code} · ` : ""}
          {person.departmentName ? `${person.departmentName} · ` : ""}
          <b className="text-foreground">{monthName(month)}</b> · {n(t.workingDays)} working days
        </p>
        {/* The month in one line of chips; Paid days, the figure payroll reads, stands apart. */}
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map((c) => (
            <span key={c.label} className={`inline-flex items-baseline gap-1 rounded-full px-2.5 py-1 text-xs ${c.cls}`}>
              <b className="text-sm tabular-nums">{n(c.v)}</b>
              {c.label}
            </span>
          ))}
          <span className="ml-auto inline-flex items-baseline gap-1 rounded-full bg-foreground px-3 py-1 text-xs text-background">
            <b className="text-sm tabular-nums">{n(t.paidDays)}</b>
            Paid days
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <ToggleGroup<"all" | "attention">
            label="Show"
            value={only}
            onChange={setOnly}
            options={[
              { value: "all", label: `All days (${days.length})` },
              { value: "attention", label: `Needs a look (${days.filter(needsLook).length})` },
            ]}
          />
          {!canEdit && <span className="text-xs text-muted-foreground">Read only — correcting a day needs HR edit access.</span>}
        </div>

        <ul className="divide-y divide-border overflow-hidden rounded-control border border-border bg-surface">
          {shown.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Nothing needs a look this month.</li>}
          {shown.map((d) => {
            const code = (d.parts[0]?.code ?? "") as DayCode | "";
            const split = d.parts.length > 1;
            const look = split ? SPLIT_LOOK : (code && DAY_LOOK[code]) || FUTURE_LOOK;
            const off = d.parts.length > 0 && d.parts.every((p) => p.code === "WO" || p.code === "H");
            const editing = edit?.date === d.date;
            const canFix = canEdit && !d.future && d.calculated.length > 0;
            const late = d.lateMin > 0;
            const early = d.issues.includes("early");
            return (
              <li key={d.date} className={`relative ${look.row}`}>
                <span aria-hidden className={`absolute inset-y-0 left-0 w-1 ${look.bar}`} />
                <div className="flex items-center gap-3 px-3 py-2">
                  {/* the date, as a calendar leaf */}
                  <div className="flex w-11 shrink-0 flex-col items-center rounded-control border border-border bg-surface py-0.5 leading-tight">
                    <span className="text-base font-bold tabular-nums">{d.date.slice(8)}</span>
                    <span className="text-[10px] uppercase text-muted-foreground">{weekday(d.date)}</span>
                  </div>
                  {/* the mark, as a coloured badge with its word */}
                  <span
                    className={`flex w-16 shrink-0 flex-col items-center rounded-control px-1 py-1 leading-tight ${look.badge}`}
                    title={d.parts.map((p) => DAY_CODE_LABEL[p.code]).join(" + ")}
                  >
                    <span className="text-base font-bold">{partsLabel(d.parts) || "—"}</span>
                    <span className="text-[9px] font-semibold uppercase tracking-wide">{split ? "Half day" : look.word}</span>
                  </span>
                  {/* the times, and every flag as a tag */}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="whitespace-nowrap text-sm tabular-nums">
                      {d.firstIn ? (
                        <>
                          <span className={late ? "font-semibold text-warning" : undefined}>{d.firstIn}</span>
                          <span className="text-muted-foreground"> → </span>
                          {d.lastOut ? (
                            <span className={early ? "font-semibold text-warning" : undefined}>{d.lastOut}</span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </>
                      ) : (
                        <span className="text-muted-foreground">{d.future ? "Still to come" : off ? DAY_CODE_LABEL[code as DayCode] : "No punch"}</span>
                      )}
                    </div>
                    {(late || early || d.issues.includes("missing") || d.coveredBy || d.permissionMin > 0 || d.permCoMin > 0 || d.corrected) && (
                      <div className="flex flex-wrap gap-1">
                        {late && <Tag tone="warning">Late {d.lateMin} min</Tag>}
                        {early && <Tag tone="warning">Left {d.earlyMin} min early</Tag>}
                        {d.issues.includes("missing") && <Tag tone="danger">{d.lastOut ? "Punch missing" : "No Out punch"}</Tag>}
                        {d.coveredBy && <Tag tone="success">Covered · {d.coveredBy}</Tag>}
                        {d.permissionMin > 0 && <Tag tone="info">Permission {hm(d.permissionMin)}</Tag>}
                        {d.permCoMin > 0 && <Tag tone="info">Perm comp-off {hm(d.permCoMin)}</Tag>}
                        {d.corrected && <Tag tone="hr">HR corrected · was {partsLabel(d.calculated) || "—"}</Tag>}
                      </div>
                    )}
                    {d.corrected && <div className="text-xs text-muted-foreground">Reason: {d.corrected.reason}</div>}
                  </div>
                  {/* the action */}
                  {canFix && !editing && (
                    <div className="flex shrink-0 items-center gap-1">
                      {d.corrected && (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => clear(d.date)}>
                          Undo
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        aria-label={`Correct ${fmtDate(d.date)}`}
                        onClick={() =>
                          setEdit({
                            date: d.date,
                            status: d.corrected?.status ?? (code === "A" || code === "PD" ? (isShortDay(d) ? "HD" : "P") : ((code as DayCode) || "P")),
                            reason: d.corrected?.reason ?? "",
                          })
                        }
                      >
                        <Pencil className="size-3.5" aria-hidden />
                        <span className="hidden sm:inline">{d.corrected ? "Change" : "Correct"}</span>
                      </Button>
                    </div>
                  )}
                </div>
                {/* the correction, under the day it changes */}
                {editing && edit && (
                  <div className="space-y-2 border-t border-border bg-primary/5 px-3 py-3">
                    <FieldRow>
                      <Field label="Mark the day as" w="term">
                        <Select aria-label="Final status" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value as DayCode })}>
                          {DAY_CODES.map((c) => (
                            <option key={c} value={c}>
                              {codeText(c)}-{DAY_CODE_LABEL[c]}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Reason" required w="name">
                        <Input
                          autoFocus
                          placeholder="Why is this day changed?"
                          value={edit.reason}
                          onChange={(e) => setEdit({ ...edit, reason: e.target.value })}
                          onKeyDown={(e) => e.key === "Enter" && edit.reason.trim() && save()}
                        />
                      </Field>
                    </FieldRow>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => setEdit(null)}>
                        Cancel
                      </Button>
                      <Button size="sm" disabled={busy || !edit.reason.trim()} onClick={save}>
                        Save
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {/* Every month since counting began, day by day (user 2026-11-17: "their whole attendance history"). */}
        <div>
          <h3 className="text-sm font-semibold">Attendance history</h3>
          <AttendanceRegister kind={person.kind} personId={person.id} />
        </div>
      </div>
    </section>
  );
}

/**
 * THE KEY (user 2026-11-23: "this key is so long, make it like a small pop-up so they can
 * read it more clearly"). One small sheet, one line per code: its coloured badge — the
 * same colour it wears in the register — and what it means.
 */
function AttendanceKey({ firstMonth }: { firstMonth: boolean }) {
  const [open, setOpen] = useState(false);
  const badge = (code: string, cls: string) => (
    <span className={`inline-flex min-w-9 justify-center rounded px-1.5 py-0.5 text-xs font-bold ${cls}`}>{code}</span>
  );
  const codes: [string, string, string][] = [
    ["P", DAY_LOOK.P.badge, "Present"],
    ["A", DAY_LOOK.A.badge, "Absent"],
    ["PD", DAY_LOOK.PD.badge, "Pending — came late, left early or missed a punch, with nothing applied. Clears with a permission or a Regularise; becomes A at month end."],
    ["HD", DAY_LOOK.HD.badge, "Half day — the cell shows both halves"],
    ["WO", DAY_LOOK.WO.badge, "Week off"],
    ["HL", DAY_LOOK.H.badge, "Holiday"],
    ["OD", DAY_LOOK.OD.badge, "On duty"],
    ["CL", DAY_LOOK.CL.badge, "Casual leave"],
    ["EL", DAY_LOOK.EL.badge, "Earned leave"],
    ["SL", DAY_LOOK.SL.badge, "Sick leave"],
    ["CO", DAY_LOOK.CO.badge, "Comp off"],
    ["LOP", DAY_LOOK.LOP.badge, "Loss of pay"],
    ["PR", "bg-warning/15 text-warning", "Permission"],
    ["PC", "bg-warning/15 text-warning", "Permission comp-off (from extra hours worked)"],
  ];
  const totals: [string, string][] = [
    ["WD", "Working days"],
    ["Perm", "Permission hours"],
    ["Perm CO", "Permission taken from extra hours worked"],
    ["Paid", "Present + OD + CL + EL + CO + week offs and holidays already past"],
  ];
  return (
    <>
      <Button variant="outline" className="ml-auto" onClick={() => setOpen(true)}>
        <Info className="size-4" aria-hidden />
        Key
      </Button>
      {open && (
        <Sheet open size="sm" alignToPane title="Key" onClose={() => setOpen(false)}>
          <div className="space-y-5 text-sm">
            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Day codes</h3>
              <ul className="space-y-1.5">
                {codes.map(([c, cls, text]) => (
                  <li key={c} className="flex items-start gap-3">
                    {badge(c, cls)}
                    <span className="pt-0.5">{text}</span>
                  </li>
                ))}
              </ul>
            </section>
            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Marks on a day</h3>
              <ul className="space-y-1.5">
                <li className="flex items-center gap-3">
                  <span className="inline-flex min-w-9 justify-center"><span className="size-2 rounded-full bg-warning" /></span>
                  Small dot under the letter — came late
                </li>
                <li className="flex items-center gap-3">
                  {badge("P", "ring-1 ring-inset ring-warning text-foreground")}
                  Amber box — corrected by HR
                </li>
              </ul>
            </section>
            <section className="space-y-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Totals</h3>
              <ul className="space-y-1.5">
                {totals.map(([c, text]) => (
                  <li key={c} className="flex items-start gap-3">
                    <b className="min-w-14 text-xs">{c}</b>
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
            </section>
            <section className="space-y-1 text-muted-foreground">
              <h3 className="text-xs font-semibold uppercase tracking-wide">Tips</h3>
              <p>Hover a day to see its punch times.</p>
              <p>Click a name to correct a day and see the whole history.</p>
              <p>
                The current month is filled up to today{firstMonth ? `, and counted from ${fmtDate(ATTENDANCE_START)}` : ""}.
              </p>
            </section>
          </div>
        </Sheet>
      )}
    </>
  );
}
