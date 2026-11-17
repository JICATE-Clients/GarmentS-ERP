"use client";

import { useRouter } from "next/navigation";
import { useDeferredValue, useState, useTransition } from "react";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Field, FieldRow } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { PersonCell } from "@/components/ui/person-avatar";
import { Select } from "@/components/ui/select";
import { ToggleGroup } from "@/components/ui/segmented";
import { fmtDate } from "@/lib/format";
import {
  ATTENDANCE_START,
  type AttPerson,
  type AttendanceSheet,
  type PersonKind,
} from "@/lib/hr/attendance-correction-types";
import { MovementDownload } from "../movement-register/movement-download";
import { AttendanceGrid } from "./attendance-grid";
import { ImproperPunches } from "./improper-punches";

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

  const activeDept = sheet.departments.some((d) => d.id === dept) ? dept : "";
  const rows = sheet.people.filter(
    (p) =>
      (!activeDept || p.departmentId === activeDept) &&
      (!search || [p.name, p.code, p.biometricId].some((v) => v?.toLowerCase().includes(search))),
  );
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
  // Total days / WO / HL / WD are the CALENDAR's, the same for everyone (user
  // 2026-11-16) — stated once, from whoever was employed the whole month.
  const month = sheet.people.reduce<AttPerson | null>((best, p) => (!best || p.totals.totalDays > best.totals.totalDays ? p : best), null)?.totals;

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
        <Field label="Month" w="term">
          <Input
            type="month"
            value={sheet.month}
            max={thisMonth}
            min={ATTENDANCE_START.slice(0, 7)}
            onChange={(e) => /^\d{4}-\d{2}$/.test(e.target.value) && e.target.value >= "2000-01" && go({ month: e.target.value })}
          />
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
            title={`Attendance ${sideLabel} ${monthName(sheet.month)}`}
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
      <p className="text-sm text-muted-foreground">
        {loading ? "Working out the month…" : `${rows.length} ${rows.length === 1 ? "person" : "people"} · ${monthName(sheet.month)}`}
        {!loading && sheet.month === ATTENDANCE_START.slice(0, 7) && ` · counted from ${fmtDate(ATTENDANCE_START)}`}
        {sheet.month === thisMonth && !loading && " · P / A filled up to today"}
      </p>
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
        {month && (
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["Total days", month.totalDays, "text-foreground"],
                ["Week off", month.weekOff, "text-success"],
                ["Holidays", month.holidays, "text-danger"],
                ["Working days", month.workingDays, "text-primary"],
              ] as const
            ).map(([label, v, cls]) => (
              <div key={label} className="flex items-baseline gap-1.5 rounded-control border border-border bg-surface px-2.5 py-1">
                <span className="text-xs text-muted-foreground">{label}</span>
                <span className={`text-base font-semibold tabular-nums ${cls}`}>{v}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      {view === "register" ? (
        <p className="text-xs text-muted-foreground">
          <b className="text-success">P</b> present · <b className="text-danger">A</b> absent · <b className="text-warning">PD</b> pending — came late, left early or missed a punch with nothing applied; clears with a permission or a Regularise, A at month end · WO week off · HL holiday · OD on duty · CL / EL / SL / CO leave · LOP loss of pay · a half day shows both halves ·{" "}
          <b className="text-warning">PR</b> permission · <b className="text-warning">PC</b> permission comp-off · orange dot late · amber box corrected by HR. Hover a day
          for its times; click a name to correct a day and see the whole history.
        </p>
      ) : view === "improper" ? null : (
      <p className="text-xs text-muted-foreground">
        Total Days in the month · WO week off · HL holiday · WD working days · P present · A absent · OD on duty · CL casual · EL earned · SL sick · CO comp off · LOP loss of pay · Perm
        permission hours · Perm CO permission taken from extra hours worked · Paid (so far) = present + OD + CL + EL + CO + week offs and holidays already past. Click a name to see and correct the
        days.
      </p>
      )}
      <div className={loading ? "opacity-60 transition-opacity" : undefined}>
        {view === "register" ? (
          <AttendanceGrid
            people={rows}
            month={sheet.month}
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
    </div>
  );
}
