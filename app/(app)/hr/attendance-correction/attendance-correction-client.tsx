"use client";

import { useRouter } from "next/navigation";
import { useDeferredValue, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Field, FieldRow } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/page-header";
import { PersonCell } from "@/components/ui/person-avatar";
import { Select } from "@/components/ui/select";
import { ToggleGroup } from "@/components/ui/segmented";
import { Sheet } from "@/components/ui/sheet";
import { useToast } from "@/components/ui/toast";
import { fmtDate } from "@/lib/format";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { clearAttendanceCorrection, saveAttendanceCorrection } from "@/lib/hr/attendance-correction-actions";
import {
  ATTENDANCE_START,
  DAY_CODES,
  DAY_CODE_LABEL,
  PUNCH_ISSUE_LABEL,
  partsLabel,
  codeText,
  type AttDay,
  type AttPerson,
  type AttendanceSheet,
  type DayCode,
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

/** A day code's colour: present green, leave blue, absent / LOP red, rest muted. */
function codeClass(code: string): string {
  if (code === "PD") return "text-warning font-semibold";
  if (code === "P") return "text-success";
  if (code === "A" || code === "LOP") return "text-danger";
  if (code === "WO" || code === "H") return "text-muted-foreground";
  return "text-primary";
}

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
          onClick={() => setOpenKey(p.key)}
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
            onOpen={(p) => setOpenKey(p.key)}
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
            onOpen={(p) => setOpenKey(p.key)}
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
      {open && (
        <PersonDays
          person={open}
          month={sheet.month}
          canEdit={canEdit && sheet.correctionsReady}
          onClose={() => setOpenKey(null)}
          onSaved={() => startTransition(() => router.refresh())}
        />
      )}
    </div>
  );
}

/** One person's month, day by day — where a day is corrected. */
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
  useUnsavedGuard(!!edit || busy);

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
  const columns: Column<AttDay>[] = [
    { header: "Date", cell: (d) => <span className="tabular-nums whitespace-nowrap">{fmtDate(d.date)}</span> },
    { header: "Day", cell: (d) => weekday(d.date) },
    { header: "In", cell: (d) => <span className="tabular-nums whitespace-nowrap">{d.firstIn ?? ""}</span> },
    { header: "Out", cell: (d) => <span className="tabular-nums whitespace-nowrap">{d.lastOut ?? ""}</span> },
    {
      header: "Late",
      align: "right",
      cell: (d) => (d.lateMin ? <span className="tabular-nums text-warning">{d.lateMin}m</span> : ""),
    },
    {
      header: "Calculated",
      cell: (d) => (
        <span className={d.corrected ? "text-muted-foreground line-through" : codeClass(d.calculated[0]?.code ?? "")}>
          {partsLabel(d.calculated) || (d.future ? "—" : "")}
          {d.issues.length > 0 && (
            <span className="block text-[10px] text-muted-foreground">
              {d.issues.map((i) => PUNCH_ISSUE_LABEL[i]).join(", ")}
              {d.coveredBy ? ` · ${d.coveredBy}` : ""}
            </span>
          )}
        </span>
      ),
    },
    {
      header: "Final",
      cell: (d) =>
        edit?.date === d.date ? (
          <Select
            aria-label="Final status"
            value={edit.status}
            onChange={(e) => setEdit({ ...edit, status: e.target.value as DayCode })}
          >
            {DAY_CODES.map((c) => (
              <option key={c} value={c}>
                {codeText(c)} — {DAY_CODE_LABEL[c]}
              </option>
            ))}
          </Select>
        ) : (
          <span className={`font-medium ${codeClass(d.parts[0]?.code ?? "")}`}>{partsLabel(d.parts)}</span>
        ),
    },
    {
      header: "Reason",
      cell: (d) =>
        edit?.date === d.date ? (
          <Input
            aria-label="Reason"
            placeholder="Why is this day changed?"
            value={edit.reason}
            required
            onChange={(e) => setEdit({ ...edit, reason: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && edit.reason.trim() && save()}
          />
        ) : (
          <span className="text-muted-foreground">
            {d.corrected?.reason ??
              [d.permissionMin && `Permission ${hm(d.permissionMin)}`, d.permCoMin && `Perm comp-off ${hm(d.permCoMin)}`]
                .filter(Boolean)
                .join(" · ")}
          </span>
        ),
    },
    {
      header: "",
      align: "right",
      cell: (d) => {
        if (!canEdit || d.future || !d.calculated.length) return null;
        if (edit?.date === d.date)
          return (
            <div className="flex justify-end gap-1">
              <Button size="sm" disabled={busy || !edit.reason.trim()} onClick={save}>
                Save
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEdit(null)}>
                Cancel
              </Button>
            </div>
          );
        return (
          <div className="flex justify-end gap-1">
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                setEdit({ date: d.date, status: d.corrected?.status ?? (d.parts[0]?.code === "A" ? "P" : (d.parts[0]?.code ?? "P")), reason: d.corrected?.reason ?? "" })
              }
            >
              {d.corrected ? "Change" : "Correct"}
            </Button>
            {d.corrected && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => clear(d.date)}>
                Undo
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  const stat = (label: string, v: string) => (
    <div className="rounded-control border border-border px-3 py-2">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{v}</div>
    </div>
  );

  return (
    <Sheet
      open
      onClose={onClose}
      size="md"
      alignToPane
      title={`${person.name}${person.code ? ` · ${person.code}` : ""} — ${monthName(month)}`}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {stat("Working days", n(t.workingDays))}
          {stat("Present", n(t.present))}
          {stat("On duty", n(t.od))}
          {stat("Leave", n(t.cl + t.el + t.sl + t.co))}
          {stat("LOP + Absent", n(t.lop + t.absent))}
          {stat("Paid days", n(t.paidDays))}
        </div>
        {!canEdit && <p className="text-sm text-muted-foreground">Read only — correcting a day needs HR edit access.</p>}
        <DataTable
          columns={columns}
          rows={person.days.filter((d) => d.calculated.length || d.future)}
          getKey={(d) => d.date}
          paginate={false}
          gridLines
          dense="spacing"
          rowClassName={(d) => (d.corrected ? "bg-warning/5" : undefined)}
          empty="No days in this month."
        />
        {/* Every month since counting began, day by day (user 2026-11-17: "their whole attendance history"). */}
        <div>
          <h3 className="text-sm font-semibold">Attendance history</h3>
          <AttendanceRegister kind={person.kind} personId={person.id} />
        </div>
      </div>
    </Sheet>
  );
}
