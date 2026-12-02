import { PersonCell } from "@/components/ui/person-avatar";
import { notFound } from "next/navigation";
import { requirePermission, can } from "@/lib/auth/server";
import {
  getRun,
  getRunLines,
  getContractorPayroll,
} from "@/lib/hr/payroll-service";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader, CardTitle, CardBody } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/status-pill";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Stat } from "@/components/ui/stat";
import { Building2, CalendarDays } from "lucide-react";
import { CalculateCta, RunActions } from "./run-actions";
import { countPendingFinesInPeriod } from "@/lib/hr/fines-service";
import Link from "next/link";
import type { LineWithName, ContractorPayrollWithName } from "@/lib/hr/payroll-service";
import type { PayrollStatus } from "@/lib/hr/types";
import type { StatusTone } from "@/components/ui/status-pill";
import { statusTone } from "@/lib/ui/status-tone";

const RUN_STATUS_TONE_OVERRIDES = {
  calculated: "info", // this module's own word — not in the shared table
  // Approved is a step in this document's life, not its end — work still follows it (was warning before the shared table, kept).
  approved: "warning",
  // Locked is the finished, signed-off state here (was success before the shared table, kept).
  locked: "success",
} as const;

function runStatusTone(status: PayrollStatus): StatusTone {
  return statusTone(status, RUN_STATUS_TONE_OVERRIDES);
}


const WORKER_TYPE_LABELS: Record<string, string> = {
  shift: "Shift",
  contractor_piece: "Piece (Contractor)",
  company_piece: "Piece (Company)",
};

// worker payroll lines table (dual A/C columns)
const workerColumns: Column<LineWithName>[] = [
  {
    header: "Worker",
    cell: (row) => (
      <PersonCell name={row.worker_name} person={row.worker_id ? `worker:${row.worker_id}` : null}>
        <span className="font-medium text-sm">{row.worker_name ?? "—"}</span>
      </PersonCell>
    ),
  },
  {
    header: "Type",
    cell: (row) => (
      <span className="text-xs text-muted-foreground">
        {WORKER_TYPE_LABELS[row.worker_type ?? ""] ?? row.worker_type ?? "—"}
      </span>
    ),
  },
  {
    header: "Days",
    align: "right",
    cell: (row) => (
      <span className="tabular-nums text-sm">{fmtNumber(row.days_worked)}</span>
    ),
  },
  {
    header: "OT hrs",
    align: "right",
    cell: (row) => (
      <span className="tabular-nums text-sm">{fmtNumber(row.ot_hours)}</span>
    ),
  },
  // A/C 1 group
  {
    header: "A/C 1 Gross",
    align: "right",
    className: "bg-info-soft/60",
    cell: (row) => (
      <span className="tabular-nums text-sm font-medium">{fmtMoney(row.actual_gross)}</span>
    ),
  },
  {
    header: "ESI",
    align: "right",
    className: "bg-info-soft/60",
    cell: (row) => (
      <span className="tabular-nums text-sm text-danger">{row.esi > 0 ? `(${fmtMoney(row.esi)})` : "—"}</span>
    ),
  },
  {
    header: "PF",
    align: "right",
    className: "bg-info-soft/60",
    cell: (row) => (
      <span className="tabular-nums text-sm text-danger">{row.pf > 0 ? `(${fmtMoney(row.pf)})` : "—"}</span>
    ),
  },
  {
    header: "A/C 1 Net",
    align: "right",
    className: "bg-info-soft/60",
    cell: (row) => (
      <span className="tabular-nums text-sm font-semibold">{fmtMoney(row.actual_net)}</span>
    ),
  },
  // A/C 2 group
  {
    header: "Pieces",
    align: "right",
    className: "bg-warning-soft/60",
    cell: (row) => (
      <span className="tabular-nums text-sm">{row.pieces > 0 ? fmtNumber(row.pieces) : "—"}</span>
    ),
  },
  {
    header: "A/C 2 Extra",
    align: "right",
    className: "bg-warning-soft/60",
    cell: (row) => (
      <span className="tabular-nums text-sm font-medium">
        {row.extra_wage > 0 ? fmtMoney(row.extra_wage) : "—"}
      </span>
    ),
  },
  {
    header: "Total net",
    align: "right",
    cell: (row) => (
      <span className="tabular-nums text-sm font-bold">{fmtMoney(row.total_net)}</span>
    ),
  },
];

/* TEN COLUMNS THAT FIT THE SCREEN (user 2026-12-02: "tighten it, all columns should fit").
   Related figures share a cell: present and cut days are one "Days" cell, ESI and PF one
   "ESI / PF" cell, fines and the advance one "Other cuts" cell. Allowance names sit under
   the amount, clipped, with the full list on hover. Read from the line's details, so a run
   calculated before 2026-12-02 shows dashes rather than wrong figures. */
const det = (row: LineWithName) => (row.details ?? {}) as Record<string, unknown>;
const cut = (n: number) => (n > 0 ? `(${fmtMoney(n)})` : "—");

/* THE MONTH'S DAYS UNDER EVERY STAFF LINE (user 2026-12-02, pointing at another app's attendance
   card: "like this for everyone it should show here"). Stored on the line at Calculate
   (details.days), so it is exactly the month that was paid. One compact strip per person:
   the working days split into what was paid and what was lost, then week offs, holidays,
   half days and anything still not processed. */
type StaffRow = LineWithName & { __days?: true };
/** A strip only where there is something to show — a line calculated before the days were stored gets none. */
const hasStrip = (l: LineWithName) => !!det(l).days || !!det(l).noAttendance;
type DayBreakdown = {
  totalDays?: number; workingDays: number; present: number; od: number; paidLeave: number; cl: number; el: number; co: number;
  lossOfPay: number; absent: number; lop: number; sl: number; pending: number;
  weekOff: number; holidays: number; halfDays: number; paidDays: number;
};
function DaysStrip({ row }: { row: LineWithName }) {
  const d = det(row).days as DayBreakdown | null | undefined;
  if (!d) return <span className="text-xs text-muted-foreground">No attendance found for this month.</span>;
  const n = (v: number) => fmtNumber(v);
  const leave = [d.cl && `CL ${n(d.cl)}`, d.el && `EL ${n(d.el)}`, d.co && `CO ${n(d.co)}`, d.od && `OD ${n(d.od)}`].filter(Boolean).join(" · ");
  const lost = [d.absent && `A ${n(d.absent)}`, d.lop && `LOP ${n(d.lop)}`, d.sl && `SL ${n(d.sl)}`].filter(Boolean).join(" · ");
  const cell = "flex flex-col px-3 py-1 leading-tight";
  const label = "text-[10px] font-medium uppercase tracking-wide text-muted-foreground";
  return (
    <div className="flex flex-wrap items-stretch divide-x divide-border rounded-md border border-border bg-card text-xs">
      <div className={cell}>
        <span className={label}>Working days</span>
        <span className="text-sm font-semibold tabular-nums">{n(d.workingDays)}</span>
      </div>
      <div className={cell}>
        <span className={label}>Present</span>
        <span className="text-sm font-semibold tabular-nums">{n(d.present)}</span>
      </div>
      <div className={cell}>
        <span className={label}>Paid leave</span>
        <span className="text-sm font-semibold tabular-nums">
          {n(d.paidLeave + d.od)}
          {leave && <span className="ml-1 text-[11px] font-normal text-muted-foreground">{leave}</span>}
        </span>
      </div>
      <div className={`${cell} ${d.lossOfPay > 0 ? "bg-danger/5" : ""}`}>
        <span className={`${label} ${d.lossOfPay > 0 ? "!text-danger" : ""}`}>Loss of pay</span>
        <span className={`text-sm font-semibold tabular-nums ${d.lossOfPay > 0 ? "text-danger" : ""}`}>
          {n(d.lossOfPay)}
          {lost && <span className="ml-1 text-[11px] font-normal text-muted-foreground">{lost}</span>}
        </span>
      </div>
      <div className={cell}>
        <span className={label}>Week off</span>
        <span className="tabular-nums">{n(d.weekOff)}</span>
      </div>
      <div className={cell}>
        <span className={label}>Holiday</span>
        <span className="tabular-nums">{n(d.holidays)}</span>
      </div>
      <div className={cell}>
        <span className={label}>Half day</span>
        <span className="tabular-nums">{n(d.halfDays)}</span>
      </div>
      <div className={`${cell} ${d.pending > 0 ? "bg-warning/10" : ""}`}>
        <span className={label}>Not processed</span>
        <span className={`tabular-nums ${d.pending > 0 ? "font-semibold text-warning" : ""}`}>{n(d.pending)}</span>
      </div>
      <div className={`${cell} bg-success/10`}>
        <span className={`${label} !text-success`}>Total paid days</span>
        <span className="text-sm font-bold tabular-nums text-success">{n(d.paidDays)}</span>
      </div>
      <div className="flex items-center px-3 py-1 text-[11px] text-muted-foreground">
        {n(d.paidDays)} paid + {n(d.lossOfPay + d.pending)} loss of pay = {n(d.paidDays + d.lossOfPay + d.pending)} of {n(d.workingDays)} working days
      </div>
    </div>
  );
}

const MONTH_LABEL = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

function SumCell({ label, value, hint, tone, bg, strong }: { label: string; value: number; hint: string; tone: string; bg?: string; strong?: boolean }) {
  return (
    <div className={`flex min-w-[9rem] flex-1 flex-col justify-center gap-0.5 px-4 py-3 ${bg ?? ""}`}>
      <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className={`tabular-nums ${strong ? "text-xl font-bold" : "text-lg font-semibold"} ${tone}`}>{fmtMoney(value)}</span>
      <span className="text-[11px] text-muted-foreground">{hint}</span>
    </div>
  );
}

const staffColumns: Column<LineWithName>[] = [
  {
    header: "Staff",
    cell: (row) => (
      <PersonCell name={row.staff_name} person={row.staff_id ? `staff:${row.staff_id}` : null}>
        <span className="text-sm font-medium">{row.staff_name ?? "—"}</span>
      </PersonCell>
    ),
  },
  {
    header: "Salary",
    align: "right",
    cell: (row) => {
      const d = det(row);
      return (
        <span className="inline-flex flex-col items-end leading-tight">
          <span className="tabular-nums">{d.monthly_salary != null ? fmtMoney(Number(d.monthly_salary)) : "—"}</span>
          {d.dayRate != null && <span className="text-xs text-muted-foreground tabular-nums">{fmtMoney(Number(d.dayRate))}/day</span>}
        </span>
      );
    },
  },
  /* The month's days for this person (from joining / to leaving), and how many of them were
     working days (less week offs and holidays) — user 2026-12-02. */
  {
    header: "Total days",
    align: "right",
    cell: (row) => {
      const d = det(row).days as DayBreakdown | null | undefined;
      if (!d) return "—";
      return (
        <span className="inline-flex flex-col items-end leading-tight whitespace-nowrap">
          <span className="tabular-nums">{d.totalDays != null ? fmtNumber(d.totalDays) : "—"}</span>
          <span className="text-xs text-muted-foreground tabular-nums">{fmtNumber(d.workingDays)} working</span>
        </span>
      );
    },
  },
  {
    header: "Days",
    align: "right",
    cell: (row) => {
      const d = det(row);
      if (d.presentDays == null) return "—";
      const c = Number(d.cutDays ?? 0);
      return (
        <span className="inline-flex flex-col items-end leading-tight whitespace-nowrap">
          <span className="tabular-nums">{fmtNumber(Number(d.presentDays))} P</span>
          {d.rule === "joined" || d.rule === "left" ? (
            <span className="text-xs font-medium text-warning">{d.rule === "joined" ? "Joined" : "Left"}</span>
          ) : c > 0 ? (
            <span className="text-xs text-danger tabular-nums">−{fmtNumber(c)} cut</span>
          ) : null}
        </span>
      );
    },
  },
  {
    header: "Earned",
    align: "right",
    cell: (row) => {
      const d = det(row);
      return <span className="tabular-nums">{d.salaryEarned != null ? fmtMoney(Number(d.salaryEarned)) : "—"}</span>;
    },
  },
  {
    header: "Allowances",
    align: "right",
    cell: (row) => {
      const d = det(row);
      const n = Number(d.allowanceTotal ?? 0);
      const names = ((d.allowances ?? []) as { label: string }[]).map((a) => a.label).join(", ");
      return (
        <span className="inline-flex max-w-[9rem] flex-col items-end leading-tight" title={names || undefined}>
          <span className="tabular-nums text-success">{n > 0 ? `+${fmtMoney(n)}` : "—"}</span>
          {/* truncate-reveal: exempt -- the full list is on the cell's title; a DataTable cell scrolls. */}
          {names && <span className="max-w-full truncate text-xs text-muted-foreground">{names}</span>}
        </span>
      );
    },
  },
  {
    header: "Gross",
    align: "right",
    cell: (row) => <span className="tabular-nums font-medium">{fmtMoney(row.actual_gross)}</span>,
  },
  {
    header: "ESI / PF",
    align: "right",
    cell: (row) =>
      !row.esi && !row.pf ? (
        "—"
      ) : (
        <span className="inline-flex flex-col items-end leading-tight text-danger tabular-nums">
          <span>{row.esi > 0 ? `ESI ${cut(row.esi)}` : "ESI —"}</span>
          <span className="text-xs">{row.pf > 0 ? `PF ${cut(row.pf)}` : "PF —"}</span>
        </span>
      ),
  },
  /* 0629 fines (capped, flagged when the cap bit) and 0936's advance instalment. */
  {
    header: "Other cuts",
    align: "right",
    cell: (row) => {
      const fine = Number(row.fine_deduction ?? 0);
      const adv = Number(det(row).advance ?? 0);
      if (!fine && !adv && !row.fine_review) return "—";
      return (
        <span className="inline-flex flex-col items-end leading-tight text-danger tabular-nums">
          {fine > 0 && <span>Fine {cut(fine)}</span>}
          {adv > 0 && <span className="text-xs">Adv {cut(adv)}</span>}
          {row.fine_review && <span className="text-xs font-medium text-warning">Review: {fmtMoney(row.fine_over_cap)} over cap</span>}
        </span>
      );
    },
  },
  {
    header: "Net",
    align: "right",
    cell: (row) => <span className="tabular-nums font-bold">{fmtMoney(row.actual_net)}</span>,
  },
];

const contractorColumns: Column<ContractorPayrollWithName>[] = [
  {
    header: "Contractor",
    cell: (row) => <span className="font-medium text-sm">{row.contractor_name ?? "—"}</span>,
  },
  {
    header: "Total pieces",
    align: "right",
    cell: (row) => (
      <span className="tabular-nums text-sm">{fmtNumber(row.total_pieces)}</span>
    ),
  },
  {
    header: "Piece value",
    align: "right",
    cell: (row) => (
      <span className="tabular-nums text-sm font-medium">{fmtMoney(row.piece_amount)}</span>
    ),
  },
  {
    header: "− Worker wages",
    align: "right",
    cell: (row) => (
      <span className="tabular-nums text-sm text-danger">({fmtMoney(row.sum_actual_wages)})</span>
    ),
  },
  {
    header: "= Extra (A/C 2)",
    align: "right",
    cell: (row) => (
      <span className="tabular-nums text-sm font-bold text-success">{fmtMoney(row.extra_wage)}</span>
    ),
  },
];

export default async function RunDetailPage({
  params,
}: {
  params: Promise<{ runId: string }>;
}) {
  await requirePermission("hr_payroll", "view");
  const { runId } = await params;

  const [run, lines, contractorRows, canEdit, canApprove] = await Promise.all([
    getRun(runId),
    getRunLines(runId),
    getContractorPayroll(runId),
    can("hr_payroll", "edit"),
    can("hr_payroll", "approve"),
  ]);

  if (!run) notFound();

  const isWorkerRun = run.run_kind === "worker";
  const pendingFines = isWorkerRun ? 0 : await countPendingFinesInPeriod(run.period_start, run.period_end);
  const totalFines = lines.reduce((s, l) => s + Number(l.fine_deduction || 0), 0);
  const flaggedLines = lines.filter((l) => l.fine_review).length;

  // summary totals
  const totalActualGross = lines.reduce((s, l) => s + l.actual_gross, 0);
  const totalEsi = lines.reduce((s, l) => s + l.esi, 0);
  const totalPf = lines.reduce((s, l) => s + l.pf, 0);
  const totalActualNet = lines.reduce((s, l) => s + l.actual_net, 0);
  const totalExtraWage = lines.reduce((s, l) => s + l.extra_wage, 0);
  const totalNet = lines.reduce((s, l) => s + l.total_net, 0);

  const STATUS_LABELS_MAP: Record<PayrollStatus, string> = {
    draft: "Draft",
    calculated: "Calculated",
    approved: "Approved",
    locked: "Locked",
    paid: "Paid",
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={run.code ?? "Payroll run"}
        description={`${run.run_kind === "worker" ? "Worker" : "Staff"} · ${fmtDate(run.period_start)} – ${fmtDate(run.period_end)}${run.location_name ? ` · ${run.location_name}` : ""}`}
        actions={
          <div className="flex items-center gap-3">
            <StatusPill tone={runStatusTone(run.status as PayrollStatus)}>
              {STATUS_LABELS_MAP[run.status as PayrollStatus]}
            </StatusPill>
            <RunActions
              runId={run.id}
              status={run.status as PayrollStatus}
              canEdit={canEdit}
              canApprove={canApprove}
              hideCalculate={run.status === "draft" && lines.length === 0}
            />
          </div>
        }
      />

      {/* ONE STRIP FOR A STAFF RUN (user 2026-12-02: "fix these cards"): the month, the unit and
          the head-count on the left, then the money in the order a payslip reads — gross, the
          deductions, net pay — each in its own tint. Replaces the meta card and the four big cards. */}
      {!isWorkerRun && (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-stretch divide-x divide-border">
            <div className="flex min-w-[12rem] flex-col justify-center gap-0.5 px-4 py-3">
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <CalendarDays className="h-4 w-4 text-primary" aria-hidden />
                {MONTH_LABEL.format(new Date(`${run.period_start}T00:00:00Z`))}
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <Building2 className="h-3.5 w-3.5" aria-hidden />
                {run.location_name ?? "All units"}
                {lines.length > 0 && <> · {lines.length} staff</>}
              </span>
            </div>
            {lines.length > 0 && (
              <>
                <SumCell label="Gross" value={totalActualGross} hint="Salary + allowances" tone="text-sky-700 dark:text-sky-300" bg="bg-sky-500/5" />
                <SumCell label="ESI" value={totalEsi} hint="Deducted" tone="text-amber-700 dark:text-amber-300" />
                <SumCell label="PF" value={totalPf} hint="Deducted" tone="text-amber-700 dark:text-amber-300" />
                {totalFines > 0 && <SumCell label="Fines" value={totalFines} hint="Deducted" tone="text-danger" />}
                <SumCell label="Net pay" value={totalActualNet} hint="To be paid" tone="text-emerald-700 dark:text-emerald-300" bg="bg-emerald-500/10" strong />
              </>
            )}
          </div>
          {(run.notes || run.approved_by) && (
            <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-border px-4 py-2 text-xs text-muted-foreground">
              {run.approved_by && <span>Approved {fmtDate(run.approved_at)}</span>}
              {run.notes && <span>Notes: {run.notes}</span>}
            </div>
          )}
        </div>
      )}

      {/* run meta strip — worker runs */}
      {isWorkerRun && (
      <Card>
        <CardBody>
          <dl className="grid grid-cols-2 gap-x-8 gap-y-2 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-muted-foreground">Period type</dt>
              <dd className="font-medium capitalize">{run.period_type}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Location</dt>
              <dd className="font-medium">{run.location_name ?? "All"}</dd>
            </div>
            {run.approved_by && (
              <div>
                <dt className="text-xs text-muted-foreground">Approved at</dt>
                <dd className="tabular-nums font-medium">{fmtDate(run.approved_at)}</dd>
              </div>
            )}
            {run.notes && (
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted-foreground">Notes</dt>
                <dd className="font-medium">{run.notes}</dd>
              </div>
            )}
          </dl>
        </CardBody>
      </Card>
      )}

      {/* summary stats */}
      {lines.length > 0 && isWorkerRun && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat
            label="A/C 1 Gross"
            value={fmtMoney(totalActualGross)}
            hint="Shift + OT wages"
            tone="neutral"
          />
          <Stat
            label="A/C 1 Net"
            value={fmtMoney(totalActualNet)}
            hint="After ESI + PF"
            tone="neutral"
          />
          {isWorkerRun && (
            <Stat
              label="A/C 2 Extra"
              value={fmtMoney(totalExtraWage)}
              hint="No deductions"
              tone="neutral"
            />
          )}
          <Stat
            label={isWorkerRun ? "Total net (all A/Cs)" : "Total net"}
            value={fmtMoney(totalNet)}
            tone="neutral"
          />
          {!isWorkerRun && (
            <Stat label="Total fines" value={fmtMoney(totalFines)} hint="Approved fines deducted" tone="neutral" />
          )}
          <Stat label="Total ESI" value={fmtMoney(totalEsi)} tone="neutral" />
          <Stat label="Total PF" value={fmtMoney(totalPf)} tone="neutral" />
        </div>
      )}

      {/* 0629 — fines that change this run's figures, said before approval */}
      {!isWorkerRun && (pendingFines > 0 || flaggedLines > 0) && (
        <Card>
          <CardBody className="space-y-1 text-sm">
            {pendingFines > 0 && (
              <p>
                <span className="font-medium text-warning">{pendingFines} fine{pendingFines === 1 ? "" : "s"} awaiting approval</span>{" "}
                for this period. Once approved they are deducted from the staff line automatically while this run is
                draft or calculated; after the run is approved they are refused for this month.{" "}
                <Link href="/hr/fines" className="text-primary underline-offset-2 hover:underline">Open Fines &amp; Deductions</Link>
              </p>
            )}
            {flaggedLines > 0 && (
              <p>
                <span className="font-medium text-warning">{flaggedLines} line{flaggedLines === 1 ? "" : "s"} flagged for review</span>{" "}
                - approved fines exceed the cap set in Payroll Settings, so only the capped amount was deducted.
              </p>
            )}
          </CardBody>
        </Card>
      )}

      {/* payroll lines */}
      <Card>
        <CardHeader>
          <CardTitle>
            {isWorkerRun ? "Worker payroll lines" : "Staff payroll lines"}
          </CardTitle>
          {isWorkerRun && (
            <div className="flex gap-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded bg-info-soft" />
                A/C 1 - Actual wage (shift + OT, ESI/PF deducted)
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded bg-warning-soft" />
                A/C 2 - Extra wage (no deductions)
              </span>
            </div>
          )}
        </CardHeader>
        <CardBody className="p-0">
          {lines.length === 0 ? (
            run.status === "draft" ? (
              <CalculateCta runId={run.id} canEdit={canEdit} kind={isWorkerRun ? "worker" : "staff"} />
            ) : (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">No lines found.</p>
            )
          ) : (
            <DataTable paginate={false}
              columns={isWorkerRun ? workerColumns : staffColumns}
              dense={isWorkerRun ? undefined : "spacing"}
              rows={isWorkerRun ? lines : lines.flatMap((l): StaffRow[] => (hasStrip(l) ? [l, { ...l, __days: true }] : [l]))}
              getKey={(row) => ((row as StaffRow).__days ? `${row.id}-days` : row.id)}
              spanRow={isWorkerRun ? undefined : (row) => ((row as StaffRow).__days ? <DaysStrip row={row} /> : null)}
              rowClassName={isWorkerRun ? undefined : (row) => ((row as StaffRow).__days || !hasStrip(row) ? undefined : "!border-b-0")}
            />
          )}
        </CardBody>
      </Card>

      {/* contractor netting — worker runs only */}
      {isWorkerRun && (
        <Card>
          <CardHeader>
            <CardTitle>Contractor payroll (netting)</CardTitle>
            <span className="text-xs text-muted-foreground">
              Piece value − Σ worker wages = extra paid to contractor (A/C 2)
            </span>
          </CardHeader>
          <CardBody className="p-0">
            {contractorRows.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                No contractor piece workers in this run.
              </p>
            ) : (
              <DataTable paginate={false}
                columns={contractorColumns}
                rows={contractorRows}
                getKey={(row) => row.id}
              />
            )}
          </CardBody>
        </Card>
      )}
    </div>
  );
}
