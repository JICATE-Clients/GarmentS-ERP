"use client";

import { PersonAvatar, PersonCell, personKeyOf } from "@/components/ui/person-avatar";
import { Undo2, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { VoiceTextarea } from "@/components/ui/voice-textarea";
import { addMinutes, PersonField, PHONE_FIELDS, PhoneActionBar, PhoneCard, PhoneCards, TimeSelect } from "./shared";
import { Field, FieldRow } from "@/components/ui/field";
import { Segmented, ToggleGroup } from "@/components/ui/segmented";
import { Sheet } from "@/components/ui/sheet";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { RowActions } from "@/components/ui/row-actions";
import { rowActionsColumn } from "@/components/ui/row-actions-column";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { Truncated } from "@/components/ui/truncated";
import { useToast } from "@/components/ui/toast";
import { useCreateIntent } from "@/lib/use-create-intent";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { today } from "@/lib/calendar";
import { fmtDate } from "@/lib/format";
import { Select } from "@/components/ui/select";
import { claimCompOff, claimCompOffHours, withdrawCompOff } from "@/lib/hr/timeoff-actions";
import { fmtDays, fmtMinutes, hhmm, statusLabel, timeoffTone, type CompOffCredit, type PersonOption } from "@/lib/hr/timeoff-types";

/** Extra time is claimed in 15-minute steps, up to 4 hours. */
const HOUR_STEPS = Array.from({ length: 16 }, (_, i) => (i + 1) * 15);

/** "1 day", or for an hour credit "1h" / "1h · 30m used". */
function creditText(r: CompOffCredit): string {
  if (!r.credit_minutes) return `${fmtDays(r.credit_days)} day`;
  return r.used_minutes > 0
    ? `${fmtMinutes(r.credit_minutes)} · ${fmtMinutes(r.used_minutes)} used`
    : fmtMinutes(r.credit_minutes);
}

/**
 * HR ▸ Time Off ▸ Compensatory Off (0770, MyJKKN §9.6).
 *
 * Claim a credit for each day worked off-schedule (up to 31 in one claim);
 * HR approves or rejects it on Time Off Approvals; an approved credit is
 * booked as leave on Leave Requests (type Compensatory Off), earliest expiry
 * first. A credit lapses a month after the day worked. Whether a biometric
 * punch exists for the worked day is recorded beside the claim, so the
 * approver can see it.
 */

type Props = {
  rows: CompOffCredit[];
  people: PersonOption[];
  selfOnly: boolean;
  /** The signed-in person ("staff:<id>"); the form opens with them picked. */
  me?: string | null;
};

export function CompOffScreen({ rows, people, selfOnly, me }: Props) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, startTransition] = useTransition();
  const t0 = today();

  const [scope, setScope] = useState<"usable" | "all">("usable");
  const visible = useMemo(
    () => (scope === "usable" ? rows.filter((r) => r.status === "pending" || (r.status === "approved" && !r.expired)) : rows),
    [rows, scope],
  );

  // Usable credit per person — approved and not expired: days, and the hours
  // still unspent (0849).
  const usableByPerson = useMemo(() => {
    const m = new Map<string, { name: string; person: string | null; days: number; minutes: number }>();
    for (const r of rows) {
      if (r.status !== "approved" || r.expired) continue;
      const k = r.staff_id ?? r.worker_id ?? "";
      const cur = m.get(k) ?? { name: r.person_name, person: personKeyOf(r), days: 0, minutes: 0 };
      if (r.credit_minutes) cur.minutes += r.credit_minutes - r.used_minutes;
      else cur.days += r.credit_days;
      m.set(k, cur);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);

  // ── claim ──
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState("");
  const [dates, setDates] = useState<string[]>([]);
  const [nextDate, setNextDate] = useState("");
  // "hours" (0849): extra time worked on a day, spent on a PERMISSION COMP-OFF.
  const [credit, setCredit] = useState<"1" | "0.5" | "hours">("1");
  // Hours: how long (a quick pick) AND when — From / To (user 2026-11-16:
  // "they can pick 1 hr but also they need to pick from 7 to 8 pm"). Picking
  // the length with a From set fills To; picking To sets the length.
  const [minutes, setMinutes] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const spanOf = (f: string, t: string) => {
    if (!f || !t) return 0;
    const [fh, fm] = f.split(":").map(Number);
    const [th, tm] = t.split(":").map(Number);
    return th * 60 + tm - (fh * 60 + fm);
  };
  const dirty = open && (dates.length > 0 || !!reason.trim());
  useUnsavedGuard(dirty || isPending);

  function openClaim() {
    setPerson(selfOnly ? (people[0]?.key ?? "") : people.some((p) => p.key === me) ? (me as string) : "");
    setDates([]);
    setNextDate("");
    setCredit("1");
    setMinutes("");
    setFrom("");
    setTo("");
    setReason("");
    setOpen(true);
  }
  useCreateIntent(() => openClaim());

  function addDate() {
    if (!nextDate || dates.includes(nextDate)) return;
    if (nextDate > t0) {
      toastError("A credit is claimed for a day already worked");
      return;
    }
    if (dates.length >= 31) {
      toastError("At most 31 dates in one claim");
      return;
    }
    setDates((d) => [...d, nextDate].sort());
    setNextDate("");
  }

  const problem = !person
    ? "Pick the person"
    : dates.length === 0
      ? "Add at least one worked date"
      : credit === "hours" && (!from || !to)
        ? "Pick when the extra time was worked - From and To"
        : credit === "hours" && spanOf(from, to) < 15
          ? "To must be at least 15 minutes after From"
          : !reason.trim()
          ? "Say what the work was"
          : null;

  function submit() {
    startTransition(async () => {
      const r =
        credit === "hours"
          ? await claimCompOffHours(person, dates, from, to, reason)
          : await claimCompOff(person, dates, Number(credit), reason);
      if (!r.ok) {
        toastError(r.error);
        return;
      }
      setOpen(false);
      success(`${r.count} credit(s) claimed - sent for approval`);
      router.refresh();
    });
  }

  function withdraw(c: CompOffCredit) {
    startTransition(async () => {
      const r = await withdrawCompOff(c.id);
      if (!r.ok) toastError(r.error);
      else {
        success("Claim withdrawn");
        router.refresh();
      }
    });
  }

  const columns: Column<CompOffCredit>[] = [
    ...(selfOnly ? [] : [{ header: "Person", cell: (r: CompOffCredit) => <PersonCell name={r.person_name} person={personKeyOf(r)} /> }]),
    {
      header: "Worked",
      cell: (r) => (
        <span className="text-sm tabular-nums whitespace-nowrap">
          {fmtDate(r.worked_date)}
          {r.extra_from && r.extra_to && (
            <span className="block text-xs text-muted-foreground">
              {hhmm(r.extra_from)}–{hhmm(r.extra_to)}
            </span>
          )}
        </span>
      ),
    },
    { header: "Credit", align: "right", cell: (r) => <span className="text-sm tabular-nums whitespace-nowrap">{creditText(r)}</span> },
    {
      header: "Punch",
      cell: (r) => (
        <span className={r.had_punch ? "text-sm text-success" : "text-sm text-muted-foreground"}>
          {r.had_punch ? "Found" : "None"}
        </span>
      ),
    },
    { header: "Expires", cell: (r) => <span className="text-sm tabular-nums">{fmtDate(r.expires_on)}</span> },
    { header: "Reason", cell: (r) => <Truncated className="max-w-[16rem] text-sm text-muted-foreground">{r.reason}</Truncated> },
  ];
  const statusColumn: Column<CompOffCredit> = {
    header: "Status",
    cell: (r) =>
      r.expired ? (
        <StatusPill tone={timeoffTone("expired")}>Expired</StatusPill>
      ) : (
        <StatusPill tone={timeoffTone(r.status)}>{statusLabel(r.status)}</StatusPill>
      ),
  };
  const rowActs = (r: CompOffCredit) => (
    <RowActions
      label={r.person_name}
      isPending={isPending}
      menu={r.status === "pending" ? [{ label: "Withdraw claim", icon: Undo2, onClick: () => withdraw(r) }] : []}
    />
  );
  const actions = rowActionsColumn<CompOffCredit>(rowActs);

  return (
    <div className="space-y-4">
      {usableByPerson.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {usableByPerson.slice(0, 12).map((p) => (
            <span key={p.name} className="inline-flex items-center gap-2 rounded-control border border-border bg-card px-3 py-1.5 text-sm">
              <PersonAvatar name={p.name} person={p.person} className="h-5 w-5 text-[8px]" />
              {p.name} ·{" "}
              {p.days > 0 && (
                <>
                  <span className="font-semibold tabular-nums">{fmtDays(p.days)}</span> day(s)
                </>
              )}
              {p.days > 0 && p.minutes > 0 && " + "}
              {p.minutes > 0 && <span className="font-semibold tabular-nums">{fmtMinutes(p.minutes)}</span>} usable
            </span>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <ToggleGroup
          label="Show"
          value={scope}
          onChange={setScope}
          options={[
            { value: "usable", label: "Pending & usable" },
            { value: "all", label: "All" },
          ]}
        />
        <div className="flex flex-wrap gap-2">
          <Link href="/hr/time-off/leave?new=1" className={buttonClasses({ variant: "outline", className: "hidden md:inline-flex" })}>
            Use days as leave
          </Link>
          <Link href="/hr/time-off/permission?new=1" className={buttonClasses({ variant: "outline", className: "hidden md:inline-flex" })}>
            Use hours as permission
          </Link>
          {people.length > 0 && (
            <Button className="hidden md:inline-flex" onClick={openClaim}>
              + Claim Credit
            </Button>
          )}
        </div>
      </div>

      <PhoneCards empty="No comp-off credits yet.">
        {visible.map((r) => (
          <PhoneCard
            key={r.id}
            color={r.expired ? "var(--muted-foreground)" : "var(--success)"}
            title={r.credit_minutes ? `${creditText(r)} credit` : `${fmtDays(r.credit_days)} day credit`}
            status={
              r.expired ? (
                <StatusPill tone={timeoffTone("expired")}>Expired</StatusPill>
              ) : (
                <StatusPill tone={timeoffTone(r.status)}>{statusLabel(r.status)}</StatusPill>
              )
            }
            when={`Worked ${fmtDate(r.worked_date)}${r.extra_from && r.extra_to ? ` ${hhmm(r.extra_from)}–${hhmm(r.extra_to)}` : ""}`}
            figure={`Use by ${fmtDate(r.expires_on)} · punch ${r.had_punch ? "found" : "none"}`}
            person={selfOnly ? null : { name: r.person_name, key: personKeyOf(r) }}
            note={r.reason}
            actions={r.status === "pending" ? rowActs(r) : undefined}
          />
        ))}
      </PhoneCards>

      <div className="hidden md:block">
        <DataTable
          columns={[...withCreatedColumns(columns, visible), statusColumn, actions]}
          rows={visible}
          getKey={(r) => r.id}
          empty="No comp-off credits yet."
        />
      </div>

      <PhoneActionBar>
        <Link href="/hr/time-off/leave?new=1" className={buttonClasses({ variant: "outline" })}>
          Use days as leave
        </Link>
        <Link href="/hr/time-off/permission?new=1" className={buttonClasses({ variant: "outline" })}>
          Use hours as permission
        </Link>
        {people.length > 0 && <Button onClick={openClaim}>+ Claim Credit</Button>}
      </PhoneActionBar>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Claim comp-off credit"
        asPage
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 text-xs text-muted-foreground">{problem ?? "Each date becomes its own credit, decided by HR."}</span>
            <div className="ml-auto flex gap-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button disabled={isPending || !!problem} onClick={submit}>
                {isPending ? "Claiming…" : "Claim"}
              </Button>
            </div>
          </div>
        }
      >
        <div className={`max-w-[48rem] space-y-4 ${PHONE_FIELDS}`}>
          <FieldRow>
            {!selfOnly && <PersonField people={people} value={person} onChange={setPerson} me={me} />}
            <Field label="Credit per day">
              <Segmented
                name="comp-off-credit"
                value={credit}
                onChange={setCredit}
                options={[
                  { value: "1", label: "Full day" },
                  { value: "0.5", label: "Half day" },
                  { value: "hours", label: "Hours" },
                ]}
              />
            </Field>
            {credit === "hours" && (
              <Field label="Extra time worked" w="code">
                <Select
                  value={minutes}
                  onChange={(e) => {
                    const m = e.target.value;
                    setMinutes(m);
                    if (m && from) setTo(addMinutes(from, Number(m)));
                  }}
                >
                  <option value="">—</option>
                  {HOUR_STEPS.map((m) => (
                    <option key={m} value={String(m)}>
                      {fmtMinutes(m)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </FieldRow>
          {credit === "hours" && (
            <FieldRow>
              <div className="grid w-full grid-cols-2 gap-3 sm:contents">
                <Field label="From" w="code" required>
                  <TimeSelect
                    value={from}
                    onChange={(v) => {
                      setFrom(v);
                      if (v && minutes) setTo(addMinutes(v, Number(minutes)));
                      else if (v && to && spanOf(v, to) < 15) setTo("");
                    }}
                  />
                </Field>
                <Field label="To" w="code" required>
                  <TimeSelect
                    value={to}
                    min={from ? addMinutes(from, 15) : undefined}
                    onChange={(v) => {
                      setTo(v);
                      const span = spanOf(from, v);
                      setMinutes(HOUR_STEPS.includes(span) ? String(span) : "");
                    }}
                  />
                </Field>
              </div>
              {from && to && spanOf(from, to) >= 15 && (
                <p className="self-end pb-2 text-sm text-muted-foreground">= {fmtMinutes(spanOf(from, to))} extra</p>
              )}
            </FieldRow>
          )}
          {credit === "hours" && (
            <p className="text-xs text-muted-foreground">
              Approved hours are used on Permission Requests as PERMISSION COMP-OFF - they do not count against the monthly
              permission limit, and lapse a month after the day worked.
            </p>
          )}

          <FieldRow>
            <Field label="Worked date" w="code" required={dates.length === 0}>
              <Input
                type="date"
                max={t0}
                value={nextDate}
                onChange={(e) => setNextDate(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && nextDate) {
                    e.preventDefault();
                    addDate();
                  }
                }}
              />
            </Field>
            <div className="flex items-end">
              <Button variant="outline" data-row-add="" disabled={!nextDate} onClick={addDate}>
                + Add date
              </Button>
            </div>
          </FieldRow>
          {dates.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {dates.map((d) => (
                <span
                  key={d}
                  className="inline-flex items-center gap-1 rounded-control border border-border bg-muted/40 px-2 py-1 text-sm tabular-nums"
                >
                  {fmtDate(d)}
                  {/* button-shape: exempt -- a round ✕ chip on a date tag */}
                  <button
                    type="button"
                    aria-label={`Remove ${fmtDate(d)}`}
                    className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={() => setDates((all) => all.filter((x) => x !== d))}
                  >
                    <X className="size-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <Field label="What was the work" required>
            <VoiceTextarea rows={3} value={reason} onValueChange={setReason} />
          </Field>
        </div>
      </Sheet>
    </div>
  );
}
