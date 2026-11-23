"use client";

import { useState, type ReactNode } from "react";
import {
  TriangleAlert,
  Ban,
  Check,
  ChevronRight,
  Clock,
  FileText,
  RotateCcw,
  UserCog,
  ArrowUpRight,
  X,
} from "lucide-react";
import { Card, CardBody } from "@/components/ui/card";
import { StatusPill } from "@/components/ui/status-pill";
import { Truncated } from "@/components/ui/truncated";
import { BudgetBreakdownChart } from "@/components/orders/budget-breakdown-chart";
import { OrderFullDataSheet } from "@/components/approvals/order-full-data-sheet";
import { fmtDate, fmtDateTime, fmtFixed, fmtNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { isRefusal, type BudgetTotals } from "@/lib/orders/budget/totals";
import { varianceRows } from "@/lib/orders/budget/breakdown";
import { VarianceTable } from "@/components/approvals/order-approval-card";
import {
  BudgetTiles,
  CostLinesCard,
  PerPieceSummaryCard,
  QuoteVerdict,
  sampleQuoteFact,
} from "@/components/approvals/budget-approval-parts";
import { quoteViewOf } from "@/lib/approvals/quote-view";
import { budgetStatusText, budgetStatusTone, type BudgetStatus } from "@/lib/orders/budget/types";
import type { OrderApprovalCard } from "@/lib/approvals/order-approval-cards";
import type { EventAction, TimelineRow } from "@/lib/approvals/types";

/**
 * THE DESKTOP APPROVAL PAGE, IN THE STAFF PROFILE'S LAYOUT (user 2026-09-30:
 * "the staff profile view UI looks a good fit for this desktop approval";
 * canvas "Approval Desktop Layout", board B). The same bento the HR ▸ Staff
 * details page uses (`hr/_person/person-profile-view.tsx`), so the approver
 * reads an order the way they already read a person:
 *
 *   profile card      → the ORDER: initials tile, RE No, customer, version and
 *                       status pills, then its key facts
 *   personal info     → Order Info: merchandiser, submitted, full order data
 *   completeness rings→ four tiles: Sales · Total cost · Profit · margin ring
 *   pay structure     → where the sales go (the glass ring, `wide`)
 *   documents         → the cost lines, every source with its chart group
 *   calendar          → the approval trail
 *   payroll summary   → per-piece summary: sold at, costs by group, profit
 *
 * The decision (Approve · Request Rework) is the page's header action, where
 * "Edit staff" sits on the profile; the comment is asked for by its confirm
 * step. The override warning moves to the right column (`overrideNote`).
 *
 * Every figure is the page's own — the live `totals` and the submitted `card` —
 * and a refusal prints its reason in place of a number: an MD must never
 * approve a "0" that really means "not known".
 */
type BudgetFacts = {
  code: string | null;
  status: BudgetStatus;
  currency_code: string | null;
  exchange_rate: number | null;
  budget_date: string | null;
  submitted_at: string | null;
  decided_at: string | null;
};

/** "AARSAN AMERICAS LLC" → "AA" — the profile tile's letters, for a customer. */
const initialsOf = (s: string | null | undefined) =>
  (s ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

export function ApprovalOverview({
  card,
  budget,
  totals,
  timeline,
  names,
  override = false,
  children,
}: {
  card: OrderApprovalCard | undefined;
  budget: BudgetFacts;
  totals: BudgetTotals;
  /** The run's steps, or null when the budget has no run. */
  timeline: TimelineRow[] | null;
  names: Record<string, string>;
  /** The viewer would act as an override — said in the right column. */
  override?: boolean;
  /** Sections that follow the cost lines in the middle column (a revision's
   *  comparison, an unresolved order, the legacy decide block). */
  children?: ReactNode;
}) {
  const [fullOpen, setFullOpen] = useState(false);
  const soId = card?.salesOrderIds[0] ?? null;
  const revision = !!card?.revision;
  const qty = card?.orderQty ?? null;
  const unit = card?.orderUnit && !isRefusal(card.orderUnit) ? ` ${card.orderUnit}` : "";
  const bd = card?.breakdown;
  const reNo = card?.reNos.join(", ") || `Budget ${budget.code ?? ""}`;
  /* THE SAMPLE QUOTE, INSIDE THE PARTS (Quote in Budget Approval, 2026-11-16) —
     null without an ok comparison, and every part is then exactly today's. */
  const view = quoteViewOf(card?.sample, bd?.ok ? bd.current : null, qty);
  const quoteFact = sampleQuoteFact(card?.sample);

  return (
    <div className="grid items-start gap-3 xl:grid-cols-12">
      {/* ═══ LEFT — the order's identity, as the profile card ═══
          ONE card, identity beside the tile rather than stacked under it
          (screenshot 3166): the profile's two tall cards pushed this column
          past the screen on their own. */}
      <div className="xl:col-span-3">
        <Card>
          <CardBody className="space-y-3">
            <div className="flex items-center gap-3">
              <div className="grid size-14 shrink-0 place-items-center rounded-2xl border border-border bg-primary-soft text-lg font-bold text-primary">
                {initialsOf(card?.customer) || <FileText aria-hidden className="size-6" />}
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-mono text-sm font-semibold text-foreground">{reNo}</div>
                <Truncated text={card?.customer ?? "—"} className="block text-xs text-muted-foreground" />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusPill tone="info">
                {card?.revision
                  ? `${card.revision.entryNo ?? "Revision"}${card.revision.revNo ? ` · Rev #${card.revision.revNo}` : ""}`
                  : "V0 · First budget"}
              </StatusPill>
              <StatusPill tone={budgetStatusTone(budget.status)}>{budgetStatusText(budget.status)}</StatusPill>
            </div>
            <dl className="divide-y divide-border rounded-lg border border-border">
              {(
                [
                  ["Style", card?.styles ?? null],
                  ["Order qty", qty == null ? null : isRefusal(qty) ? qty.refused : `${fmtNumber(qty)}${unit}`],
                  ["Earliest ship", card?.earliestShipment ? fmtDate(card.earliestShipment) : null],
                  ...(quoteFact ? ([["Sample quote", quoteFact]] as [string, string][]) : []),
                  [
                    "Currency",
                    budget.currency_code ? `${budget.currency_code} @ ${fmtFixed(budget.exchange_rate ?? 1)}` : null,
                  ],
                  [
                    "Budget",
                    `No. ${budget.code ?? "—"}${budget.budget_date ? ` · ${fmtDate(budget.budget_date)}` : ""}`,
                  ],
                  ["Merchandiser", card?.merchandiser ?? null],
                  ["Submitted by", card?.submittedBy ?? null],
                  ["Submitted", budget.submitted_at ? fmtDateTime(budget.submitted_at) : null],
                  ...(budget.decided_at ? ([["Decided", fmtDateTime(budget.decided_at)]] as [string, string][]) : []),
                ] as [string, string | null][]
              ).map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-3 px-3 py-1.5">
                  <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
                  <dd className="m-0 min-w-0 text-right">
                    <Truncated text={value ?? "—"} className="block text-xs font-semibold text-foreground" />
                  </dd>
                </div>
              ))}
            </dl>
            {soId && (
              <button
                type="button"
                onClick={() => setFullOpen(true)}
                className="flex h-8 w-full items-center justify-center gap-1 rounded-control border border-border px-3 text-xs font-medium text-primary hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                View full order data
                <ChevronRight className="size-3.5" aria-hidden />
              </button>
            )}
            {soId && fullOpen && (
              <OrderFullDataSheet
                open
                onClose={() => setFullOpen(false)}
                salesOrderId={soId}
                title={reNo}
                revision={revision}
              />
            )}
          </CardBody>
        </Card>
      </div>

      {/* ═══ MIDDLE — tiles, the ring, the cost lines ═══ */}
      <div className="min-w-0 space-y-3 xl:col-span-6">
        {/* CLICK ANYWHERE ON THE BUDGET OPENS THE ORDER'S FULL DATA
            (budgetupdate.md §7D) — tiles, ring and cost lines, as the phone
            card's budget block does. The pointer's way in only: the real
            <button> in the left card ("View full order data") is the
            keyboard's and the screen reader's, so this is never mouse-only.
            A tap on a ring colour stops at the chart (it picks the colour). */}
        <div
          className={cn("space-y-3", soId && "cursor-pointer")}
          onClick={soId ? () => setFullOpen(true) : undefined}
        >
        <QuoteVerdict view={view} />
        <BudgetTiles totals={totals} qty={qty} view={view} />

        {bd?.ok ? (
          <BudgetBreakdownChart
            current={bd.current}
            compare={false}
            wide
            quote={view ? { baseline: view.baseline, qty } : null}
          />
        ) : (
          <Card>
            <CardBody>
              <p className="text-sm text-warning">Breakdown unavailable{bd && !bd.ok ? ` — ${bd.refused}` : ""}</p>
            </CardBody>
          </Card>
        )}

        <CostLinesCard totals={totals} qty={qty} view={view} causes={card?.sampleCauses ?? null} />
        </div>

        {children}
      </div>

      {/* ═══ RIGHT — the trail, the per-piece summary, the override ═══ */}
      <div className="space-y-3 xl:col-span-3">
        {timeline && timeline.length > 0 && (
          <Card>
            <CardBody className="space-y-3">
              <h2 className="text-sm font-semibold text-foreground">Approval</h2>
              <ApprovalTrail
                rows={timeline}
                names={names}
                submitted={
                  budget.submitted_at
                    ? `${card?.submittedBy ? `${card.submittedBy} · ` : ""}${fmtDateTime(budget.submitted_at)}`
                    : null
                }
              />
            </CardBody>
          </Card>
        )}

        <PerPieceSummaryCard totals={totals} current={bd?.ok ? bd.current : null} qty={qty} view={view} />

        {/* V0 vs PROPOSED, BY BUCKET (budgetupdate.md §7C: "a right-aligned
            financial matrix comparing the baseline approved budget (V0)
            against the proposed budget") — the phone card's own table, per
            piece sold, on a revision only. The desktop page dropped it when
            the card went; the by-cost-head comparison below the cost lines
            answers a different question (which lines moved). */}
        {bd?.ok && bd.original && (
          <VarianceTable
            rows={varianceRows(bd.original, bd.current, card?.v0Qty ?? null, qty)}
            revNo={card?.revision?.revNo ?? null}
          />
        )}

        {/* THE OVERRIDE, SAID BEFORE THE CLICK — moved here from the action
            bar, which now sits in the page header (`overrideNote={false}`). */}
        {override && (
          <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-1.5 text-xs text-warning">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            You are not an approver on this step — acting here is recorded as an override.
          </div>
        )}
      </div>
    </div>
  );
}

const STEP_ICON: Record<EventAction, typeof Check> = {
  submit: Clock,
  approve: Check,
  reject: X,
  return: RotateCcw,
  cancel: Ban,
  delegate: UserCog,
  sla_breach: TriangleAlert,
  forward: ArrowUpRight,
};
const STEP_WORD: Record<EventAction, string> = {
  submit: "Submitted",
  approve: "Approved",
  reject: "Sent back for rework",
  return: "Returned",
  cancel: "Cancelled",
  delegate: "Delegated",
  sla_breach: "Overdue",
  forward: "Sent on",
};

/**
 * THE APPROVAL TRAIL — the profile's key-dates list, for steps: a dot, the
 * step, what happened, who and when; a step's comment shows under it. Compact
 * on purpose (user 2026-09-30: "compact the approval step section").
 */
export function ApprovalTrail({
  rows,
  names,
  submitted,
}: {
  rows: TimelineRow[];
  names: Record<string, string>;
  submitted: string | null;
}) {
  return (
    <ol className="space-y-2.5">
      {submitted && (
        <TrailItem tone="done" icon={Check} title="Submitted" line={submitted} />
      )}
      {rows.map((r, i) => {
        const actor = r.actor_id ? names[r.actor_id] : null;
        const tone = r.action === "approve" ? "done" : r.action ? "bad" : r.is_current ? "wait" : "idle";
        return (
          <TrailItem
            key={`${r.step_order}-${i}`}
            tone={tone}
            icon={r.action ? STEP_ICON[r.action] : Clock}
            title={`Step ${r.step_order} · ${r.step_label}`}
            line={[
              r.action ? STEP_WORD[r.action] : r.is_current ? "Waiting" : "Next",
              actor,
              r.acted_at ? fmtDateTime(r.acted_at) : null,
              r.is_override ? "override" : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            comment={r.comment}
          />
        );
      })}
    </ol>
  );
}

function TrailItem({
  tone,
  icon: Icon,
  title,
  line,
  comment,
}: {
  tone: "done" | "bad" | "wait" | "idle";
  icon: typeof Check;
  title: string;
  line: string;
  comment?: string | null;
}) {
  return (
    <li className="flex gap-2.5">
      <span
        className={cn(
          "mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full",
          tone === "done" && "bg-success/15 text-success",
          tone === "bad" && "bg-danger/15 text-danger",
          tone === "wait" && "bg-warning/15 text-warning",
          tone === "idle" && "border border-dashed border-border text-muted-foreground",
        )}
      >
        <Icon className="size-3" aria-hidden />
      </span>
      <div className="min-w-0">
        <div className="text-sm font-semibold text-foreground">{title}</div>
        <div className={cn("text-[11px]", tone === "wait" ? "text-warning" : "text-muted-foreground")}>{line}</div>
        {comment && <p className="mt-0.5 text-xs text-foreground">“{comment}”</p>}
      </div>
    </li>
  );
}
