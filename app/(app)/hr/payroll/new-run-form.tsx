"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, CalendarRange, ChevronLeft, ChevronRight, Users, HardHat } from "lucide-react";
import { useCreateIntent } from "@/lib/use-create-intent";
import { Button, buttonClasses } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldRow } from "@/components/ui/field";
import { Segmented } from "@/components/ui/segmented";
import { PageHeader } from "@/components/ui/page-header";
import { useToast } from "@/components/ui/toast";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { createRun } from "@/lib/hr/payroll-actions";
import { addDays, endOfMonth } from "@/lib/calendar";
import { fmtDate } from "@/lib/format";

/** The list's "New run": opens the full screen (user 2026-12-02: "i don't want this like pop up ui, an actual screen"). */
export function NewRunButton() {
  const router = useRouter();
  useCreateIntent(() => router.push("/hr/payroll/new"));
  return (
    <Link href="/hr/payroll/new" className={buttonClasses()}>
      New run
    </Link>
  );
}

const shiftMonth = (ym: string, by: number) =>
  by < 0 ? addDays(`${ym}-01`, -1).slice(0, 7) : addDays(endOfMonth(`${ym}-01`), 1).slice(0, 7);

/**
 * NEW PAYROLL RUN — a screen of its own, laid flat on the page (user 2026-12-02: "remove that
 * overall box … i want good ui here"). Choices are one click (Segmented), the month steps with
 * ‹ ›, and the right side says exactly what will be created before Create is pressed. There is
 * no Unit choice: the run is for the unit the person is working in (createRun sets it).
 *
 * A STAFF run is one whole month (salary ÷ 26 a day, `computeStaffMonth`), so it asks for a MONTH
 * and fills the 1st and the last day itself. A worker run keeps its two dates.
 */
export function NewRunScreen({ unitName, defaultMonth }: { unitName: string | null; defaultMonth: string }) {
  const [pending, startTransition] = useTransition();
  const { success, error } = useToast();
  const router = useRouter();

  const [kind, setKind] = useState<"staff" | "worker">("staff");
  const [month, setMonth] = useState(defaultMonth);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [notes, setNotes] = useState("");
  const dirty = kind !== "staff" || month !== defaultMonth || !!start || !!end || !!notes.trim();
  useUnsavedGuard(dirty || pending);

  const periodStart = kind === "staff" ? (month ? `${month}-01` : "") : start;
  const periodEnd = kind === "staff" ? (month ? endOfMonth(`${month}-01`) : "") : end;

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (!periodStart || !periodEnd) {
      error(kind === "staff" ? "Pick the month." : "Pick the period start and end.");
      return;
    }
    startTransition(async () => {
      const result = await createRun({
        run_kind: kind,
        period_type: kind === "staff" ? "monthly" : "weekly",
        period_start: periodStart,
        period_end: periodEnd,
        notes: notes.trim() || null,
      });
      if (result.ok) {
        success("Payroll run created");
        router.push(`/hr/payroll/${result.runId}`);
      } else {
        error(result.error);
      }
    });
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="New payroll run"
        description={`For ${unitName ?? "your unit"} — the unit you are working in`}
        actions={
          <>
            <Link href="/hr/payroll" className={buttonClasses({ variant: "outline" })}>
              Cancel
            </Link>
            <Button type="submit" form="new-payroll-run" disabled={pending}>
              {pending ? "Creating…" : "Create run"}
            </Button>
          </>
        }
      />

      {/* ONE COMPACT BLOCK (user 2026-12-02: "cute, tidy, compacted"): the two choices side by
          side, a strip of chips saying what will be created, then notes. Capped at 44rem —
          Run for (~19rem) + the month stepper (~16rem) + the gap fit on one line. */}
      <form id="new-payroll-run" onSubmit={submit} data-focus-scope className="max-w-[44rem] space-y-5">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Run for</p>
            <Segmented<"staff" | "worker">
              name="run-kind"
              value={kind}
              onChange={setKind}
              options={[
                { value: "staff", label: "Staff · monthly", icon: Users },
                { value: "worker", label: "Workers · weekly", icon: HardHat },
              ]}
            />
          </div>

          {kind === "staff" ? (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                Month <span className="text-danger">*</span>
              </p>
              <div className="flex items-center gap-1.5">
                <Button type="button" variant="outline" size="icon" aria-label="Previous month" onClick={() => setMonth((m) => shiftMonth(m || defaultMonth, -1))}>
                  <ChevronLeft aria-hidden />
                </Button>
                <Field label={null} w="term" required>
                  <Input type="month" aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} />
                </Field>
                <Button type="button" variant="outline" size="icon" aria-label="Next month" onClick={() => setMonth((m) => shiftMonth(m || defaultMonth, 1))}>
                  <ChevronRight aria-hidden />
                </Button>
              </div>
            </div>
          ) : (
            <FieldRow>
              <Field label="From" w="term" required>
                <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
              </Field>
              <Field label="To" w="term" required>
                <Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
              </Field>
            </FieldRow>
          )}
        </div>

        {/* What will be created, as chips — read before Create is pressed. */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 font-medium text-primary">
            <Building2 className="h-3.5 w-3.5" aria-hidden />
            {unitName ?? "No unit selected"}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-violet-500/10 px-3 py-1 font-medium text-violet-700 dark:text-violet-300">
            {kind === "staff" ? <Users className="h-3.5 w-3.5" aria-hidden /> : <HardHat className="h-3.5 w-3.5" aria-hidden />}
            {kind === "staff" ? "Staff" : "Workers"}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-3 py-1 font-medium tabular-nums text-emerald-700 dark:text-emerald-300">
            <CalendarRange className="h-3.5 w-3.5" aria-hidden />
            {periodStart && periodEnd ? `${fmtDate(periodStart)} – ${fmtDate(periodEnd)}` : "Pick the dates"}
          </span>
        </div>

        {kind === "staff" && (
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">How it pays:</span> 1 day = salary ÷ 26 · full month loses its
            absent / LOP days · joined or left in the month gets present days × 1 day · allowances added.
          </p>
        )}

        <Field label="Notes (optional)">
          <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Anything HR should know about this run" />
        </Field>

        <p className="text-xs text-muted-foreground">
          Starts as a draft — press <span className="font-medium text-foreground">Calculate</span> on the next screen. To run
          another unit, switch it at the bottom of the menu.
        </p>
      </form>
    </div>
  );
}
