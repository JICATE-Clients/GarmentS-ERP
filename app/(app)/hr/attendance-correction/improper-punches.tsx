"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ClipboardCheck, Hourglass } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PersonCell } from "@/components/ui/person-avatar";
import { ToggleGroup } from "@/components/ui/segmented";
import { Sheet } from "@/components/ui/sheet";
import { StatusPill } from "@/components/ui/status-pill";
import { useToast } from "@/components/ui/toast";
import { fmtDate } from "@/lib/format";
import { saveAttendanceCorrection } from "@/lib/hr/attendance-correction-actions";
import { isShortDay, type AttDay, type AttPerson } from "@/lib/hr/attendance-correction-types";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { statusTone, type StatusToneOverrides } from "@/lib/ui/status-tone";

/**
 * IMPROPER PUNCHES (user 2026-11-17: "one improper punches inside this page
 * itself, so if someone like HR clicks it they can see why they show
 * pending"). Every day of the month someone punched improperly — late past
 * the grace, out before Punch Out, or a punch missing — one line each: whose,
 * when, the punches, exactly what was wrong by how many minutes, and where it
 * stands now. Read off the same days as the register, so the two never
 * disagree.
 */

type Line = { p: AttPerson; d: AttDay; status: Status };
type Status = "Pending" | "Submitted" | "Cleared" | "Absent";

/** Where an improper day stands. "Absent" is the month-end rule biting — a
 *  failure, so danger, where the shared table leaves an unknown word neutral. */
const PUNCH_STATUS: StatusToneOverrides = { absent: "danger" };

function statusOf(d: AttDay): Status {
  if (d.coveredBy || d.corrected) return "Cleared";
  if (d.regulariseAsked) return "Submitted";
  if (d.parts.some((x) => x.code === "PD")) return "Pending";
  return "Absent";
}

const WHY: Record<Status, string> = {
  Pending: "Nothing applied - A at month end",
  Submitted: "Regularise waiting on HOD / HR",
  Cleared: "",
  Absent: "The month closed with nothing applied",
};

/** The counts above the table — each one is a filter. */
const COUNTS: { status: Status; word: string; cls: string }[] = [
  { status: "Pending", word: "pending", cls: "text-warning" },
  { status: "Submitted", word: "regularise waiting", cls: "text-foreground" },
  { status: "Cleared", word: "cleared", cls: "text-success" },
  { status: "Absent", word: "turned absent", cls: "text-danger" },
];

/** 349 → "5h 49m". */
const hrs = (min: number) => (min >= 60 ? `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ""}` : `${min}m`);

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function whatHappened(d: AttDay): string {
  const out: string[] = [];
  if (d.issues.includes("late")) out.push(`Came ${d.lateMin} min late`);
  if (d.issues.includes("early")) out.push(`left ${d.earlyMin} min early`);
  if (d.issues.includes("missing")) out.push(d.lastOut ? "a punch is missing" : "no Out punch");
  const s = out.join(", ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function ImproperPunches({
  people,
  onOpen,
  canEdit,
  onSaved,
}: {
  people: AttPerson[];
  onOpen: (p: AttPerson) => void;
  /** HR: may correct a day and raise a regularise for someone. A HOD views. */
  canEdit: boolean;
  onSaved: () => void;
}) {
  const router = useRouter();
  const { success, error } = useToast();
  // "open" = needs action, "all", or ONE status picked from the counts (user 2026-11-17: "make the counts clickable").
  const [show, setShow] = useState<"open" | "all" | Status>("open");
  // Mark present — the line being corrected, and the reason HR gives.
  // FULL OR HALF (user 2026-11-18): a short day — came after lunch, left before
  // it — is suggested as Half day, so a morning off is not paid as a day worked.
  const [marking, setMarking] = useState<{ line: Line; reason: string; status: "P" | "HD" } | null>(null);
  const [busy, startBusy] = useTransition();
  useUnsavedGuard(!!marking || busy);

  const all = useMemo<Line[]>(
    () =>
      people
        .flatMap((p) => p.days.filter((d) => d.issues.length > 0).map((d) => ({ p, d, status: statusOf(d) })))
        // Newest day first, then by name — the operator works from yesterday back.
        .sort((a, b) => (a.d.date === b.d.date ? a.p.name.localeCompare(b.p.name) : a.d.date < b.d.date ? 1 : -1)),
    [people],
  );
  const lines =
    show === "open"
      ? all.filter((l) => l.status === "Pending" || l.status === "Submitted")
      : show === "all"
        ? all
        : all.filter((l) => l.status === show);
  const count = (s: Status) => all.filter((l) => l.status === s).length;

  const markPresent = () => {
    if (!marking) return;
    const { line, reason, status } = marking;
    startBusy(async () => {
      const r = await saveAttendanceCorrection({ kind: line.p.kind, personId: line.p.id, date: line.d.date, status, reason });
      if (!r.ok) {
        error(r.error);
        return;
      }
      success(`${line.p.name} — ${fmtDate(line.d.date)} marked ${status === "HD" ? "a half day" : "present"}.`);
      setMarking(null);
      onSaved();
    });
  };

  const columns: Column<Line>[] = [
    {
      header: "Name",
      className: "w-44",
      cell: ({ p }) => (
        <button type="button" className="text-left hover:underline" aria-label={`Open ${p.name}'s days`} onClick={() => onOpen(p)}>
          <PersonCell name={p.name} person={p.key}>
            <span className="block text-sm font-medium">{p.name}</span>
            <span className="block text-xs text-muted-foreground">{p.departmentName || "—"}</span>
          </PersonCell>
        </button>
      ),
    },
    {
      header: "Date",
      className: "w-28",
      cell: ({ d }) => (
        <span className="tabular-nums">
          {fmtDate(d.date)}
          <span className="block text-xs text-muted-foreground">{WEEKDAY[new Date(`${d.date}T00:00:00Z`).getUTCDay()]}</span>
        </span>
      ),
    },
    { header: "In", className: "w-20", cell: ({ d }) => <span className="tabular-nums">{d.firstIn ?? "—"}</span> },
    { header: "Out", className: "w-20", cell: ({ d }) => <span className="tabular-nums">{d.lastOut ?? "—"}</span> },
    {
      header: "What happened",
      className: "w-56",
      cell: ({ d }) => (
        <span>
          {whatHappened(d)}
          {d.coveredBy && <span className="block text-xs text-muted-foreground">Covered by {d.coveredBy}</span>}
          {!d.coveredBy && d.corrected && <span className="block text-xs text-muted-foreground">Corrected by HR: {d.corrected.reason}</span>}
        </span>
      ),
    },
    {
      // The listing is full width; the spare width goes to Status, the column read most.
      header: "Status",
      cell: ({ status }) => (
        <span>
          <StatusPill tone={statusTone(status, PUNCH_STATUS)}>{status}</StatusPill>
          {WHY[status] && <span className="mt-0.5 block text-xs text-muted-foreground">{WHY[status]}</span>}
        </span>
      ),
    },
    /* ACTION (user 2026-11-17: "how they gonna approve or do something").
       Pending / Absent: HR marks the day present with a reason (the employee's
       own way is a Regularise from their Calendar). Submitted: the request is decided in Time Off
       Approvals — HOD first, then HR. Cleared: nothing left to do. */
    {
      header: "Action",
      className: "w-40",
      cell: (line) => {
        const { p, status } = line;
        if (status === "Submitted") {
          return (
            <Button
              size="sm"
              variant="outline"
              aria-label={"Review " + p.name + "'s regularise in Time Off Approvals"}
              title="Approve or reject it in Time Off Approvals"
              onClick={() => router.push("/hr/time-off/approvals")}
            >
              <ClipboardCheck className="size-4 text-primary" aria-hidden />
              Review request
            </Button>
          );
        }
        if (status === "Pending" || status === "Absent") {
          if (!canEdit) {
            return (
              <span className="inline-flex items-center gap-1 rounded-full bg-warning/10 px-2 py-0.5 text-xs font-medium text-warning">
                <Hourglass className="size-3.5" aria-hidden />
                With the employee
              </span>
            );
          }
          // A regularise is the EMPLOYEE's own request (the form applies only for
          // the person signed in), so HR's own action here is the correction.
          return (
            <Button
              size="sm"
              variant="approve"
              aria-label={"Mark " + p.name + " present"}
              title="Correct the day to P, with a reason"
              onClick={() => setMarking({ line, reason: "", status: isShortDay(line.d) ? "HD" : "P" })}
            >
              <CheckCircle2 className="size-4" aria-hidden />
              Mark present
            </Button>
          );
        }
        return null;
      },
    },
  ];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <ToggleGroup<"open" | "all">
          label="Show"
          value={show === "open" ? "open" : "all"}
          onChange={setShow}
          options={[
            { value: "open", label: "Needs action" },
            { value: "all", label: "All" },
          ]}
        />
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          {COUNTS.map(({ status, word, cls }) => {
            const on = show === status;
            return (
              <button
                key={status}
                type="button"
                title={on ? "Show what needs action again" : "Show only these"}
                aria-label={(on ? "Stop showing only " : "Show only ") + word}
                onClick={() => setShow(on ? "open" : status)}
                className={
                  "rounded-full border px-2.5 py-0.5 transition-colors hover:bg-surface-muted " +
                  (on ? "border-primary bg-primary/10 font-semibold" : "border-border")
                }
              >
                <b className={cls}>{count(status)}</b> <span className="text-muted-foreground">{word}</span>
              </button>
            );
          })}
        </div>
      </div>
      {canEdit && (
        <p className="text-xs text-muted-foreground">
          Action: Mark present corrects the day to P with a reason · the employee can instead raise a Regularise from their Calendar, which is approved or rejected in Time Off
          Approvals.
        </p>
      )}
      <DataTable
        columns={columns}
        rows={lines}
        getKey={(l) => `${l.p.key}|${l.d.date}`}
        gridLines
        dense="spacing"
        empty={
          show === "open"
            ? "Nothing waiting — every improper punch this month is cleared."
            : show === "all"
              ? "No improper punches this month."
              : "No " + COUNTS.find((c) => c.status === show)?.word + " days this month."
        }
      />
      {marking && (
        <Sheet
          open
          size="sm"
          alignToPane
          onClose={() => !busy && setMarking(null)}
          title={`Mark present — ${marking.line.p.name}, ${fmtDate(marking.line.d.date)}`}
          footer={
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={() => setMarking(null)}>
                Cancel
              </Button>
              <Button disabled={busy || !marking.reason.trim()} onClick={markPresent}>
                {marking.status === "HD" ? "Mark half day" : "Mark present"}
              </Button>
            </div>
          }
        >
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {whatHappened(marking.line.d)}
              {marking.line.d.firstIn ? ` · in ${marking.line.d.firstIn}` : ""}
              {marking.line.d.lastOut ? `, out ${marking.line.d.lastOut}` : ""}.
              {marking.line.d.shiftMin ? (
                <>
                  {" "}Worked <b className="text-foreground">{hrs(marking.line.d.workedMin)}</b> of a {hrs(marking.line.d.shiftMin)} shift.
                </>
              ) : null}
            </p>
            {isShortDay(marking.line.d) && (
              <p className="rounded-control bg-warning/10 px-3 py-2 text-xs text-warning">
                Less than half the shift — Half day is suggested. Choose Full day only if they really worked the day.
              </p>
            )}
            <ToggleGroup<"P" | "HD">
              label="Count the day as"
              value={marking.status}
              onChange={(v) => setMarking((m) => (m ? { ...m, status: v } : m))}
              options={[
                { value: "P", label: "Full day (1 paid)" },
                { value: "HD", label: "Half day (½ paid)" },
              ]}
            />
            <Field label="Reason" required>
              <Input
                autoFocus
                value={marking.reason}
                placeholder="e.g. BUS LATE, INFORMED HOD"
                onChange={(e) => setMarking((m) => (m ? { ...m, reason: e.target.value } : m))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && marking.reason.trim()) markPresent();
                }}
              />
            </Field>
          </div>
        </Sheet>
      )}
    </div>
  );
}
