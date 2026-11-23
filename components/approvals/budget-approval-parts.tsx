"use client";

import { Card, CardBody } from "@/components/ui/card";
import { Truncated } from "@/components/ui/truncated";
import { fmtDate, fmtFixed, fmtMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  BUDGET_SOURCE_LABELS,
  isRefusal,
  suppressedRefusal,
  type BudgetSource,
  type BudgetTotals,
  type Refusal,
} from "@/lib/orders/budget/totals";
import { MARGIN_TARGET_PCT, bucketLabelOfSource, perPiece, type BudgetBreakdown } from "@/lib/orders/budget/breakdown";
import { SOURCE_NOT_SPLIT } from "@/lib/orders/sample-link/baseline-calc";
import type { SampleComparison } from "@/lib/orders/sample-link/baseline-calc";
import type { SampleSourceKey } from "@/lib/orders/sample-link/types";
import { revisionShort } from "@/lib/sales/sample-costing/types";
import type { QuoteView } from "@/lib/approvals/quote-view";
import type { SampleCauses } from "@/lib/approvals/sample-causes";

/**
 * THE BUDGET APPROVAL'S PARTS, ONCE (Quote in Budget Approval, user 2026-11-16:
 * "the Budget Approval page and the My Approvals decision sheet are ONE
 * approval"). Orders ▸ Budget Approval (`approval-overview.tsx`) and the My
 * Approvals decision sheet (`approvals-inbox-screen.tsx`) both draw the four
 * tiles, the Cost Lines and the Per Piece Summary from HERE, so a phone and a
 * desktop cannot show the same budget two ways.
 *
 * Each part takes an optional `view` — the sample quote (`quoteViewOf`). With
 * none, the part is exactly what it was before the quote existed. With one,
 * the quote rides INSIDE the part: a line under each tile, two columns on the
 * Cost Lines, a column on the Per Piece Summary.
 *
 * Colours carry one meaning: a COST that rose, or a sales / profit / margin
 * that fell, is danger; the reverse is success; the arrow and the figure are
 * always printed, so colour is never the only signal.
 */

type Fig = number | Refusal;

/* Two decimals everywhere a figure sits in a column — "5,00,304.00" beside
   "2,13,518.22", never "5,00,304" (screenshot 3166). */
export const figText = (v: Fig | null | undefined, suffix = "") =>
  v == null ? "—" : isRefusal(v) ? v.refused : `${fmtFixed(v)}${suffix}`;
const perPcText = (v: Fig) => (isRefusal(v) ? v.refused : `${fmtFixed(v)} / pc`);
export const signTone = (v: Fig) => (isRefusal(v) ? "text-warning" : v < 0 ? "text-danger" : "text-success");
const money = (v: Fig) => (isRefusal(v) ? "—" : fmtMoney(v));

/** "up is bad" for a cost, "up is good" for sales / profit / margin. */
function changeTone(d: Fig, upIsGood: boolean): string {
  if (isRefusal(d) || d === 0) return "text-muted-foreground";
  return d > 0 === upIsGood ? "text-success" : "text-danger";
}
function arrowText(d: Fig, fmt: (n: number) => string): string {
  if (isRefusal(d)) return "—";
  if (d === 0) return "same";
  return `${d > 0 ? "▲" : "▼"} ${fmt(Math.abs(d))}`;
}

// ---------------------------------------------------------------------------
// (a) The order card's "Sample quote" row
// ---------------------------------------------------------------------------

/**
 * "SMP/26-27/0042 · CST/26-27/0007 Rev 1 · approved 14/10/2026", one per
 * costing — or, where a comparison was refused, "Not compared — <reason>"
 * (the one-line refusal). Null when no style links a sample: the row is not
 * drawn and the order card is today's.
 */
export function sampleQuoteFact(sample: SampleComparison | null | undefined): string | null {
  if (!sample) return null;
  if (!sample.ok) return `Not compared — ${sample.refused}`;
  return sample.sheets
    .map((s) =>
      [
        s.smp_no,
        s.costing_code ? `${s.costing_code} ${revisionShort(s.version)}` : null,
        s.approved_at ? `approved ${fmtDate(s.approved_at)}` : null,
      ]
        .filter(Boolean)
        .join(" · "),
    )
    .join("; ");
}

// ---------------------------------------------------------------------------
// (c) The verdict line
// ---------------------------------------------------------------------------

/** "+₹4.00/pc over the sample quote · margin 16.5% → 15.4% · ₹48,000 less profit". */
export function QuoteVerdict({ view, className }: { view: QuoteView | null; className?: string }) {
  if (!view) return null;
  const total = view.row("total");
  const margin = view.row("margin");
  const parts: { text: string; tone: string }[] = [];
  if (total && !isRefusal(total.delta)) {
    const d = total.delta;
    parts.push({
      text: d === 0 ? "Same cost per piece as the sample quote" : `${d > 0 ? "+" : "−"}${fmtMoney(Math.abs(d))}/pc ${d > 0 ? "over" : "under"} the sample quote`,
      tone: changeTone(d, false),
    });
  } else if (total && isRefusal(total.delta)) {
    parts.push({ text: `Cost vs the sample quote — ${total.delta.refused}`, tone: "text-warning" });
  }
  if (margin && !isRefusal(margin.v0) && !isRefusal(margin.now)) {
    parts.push({ text: `margin ${fmtFixed(margin.v0, 1)}% → ${fmtFixed(margin.now, 1)}%`, tone: changeTone(margin.delta, true) });
  }
  const p = view.profit.deltaOrder;
  if (!isRefusal(p) && p !== 0) {
    parts.push({ text: `${fmtMoney(Math.abs(p))} ${p < 0 ? "less" : "more"} profit`, tone: changeTone(p, true) });
  }
  if (parts.length === 0) return null;
  return (
    <p className={cn("rounded-lg border border-border bg-surface px-3 py-2 text-sm", className)}>
      {parts.map((x, i) => (
        <span key={i} className={cn(i === 0 && "font-semibold", x.tone)}>
          {i > 0 && <span className="text-muted-foreground"> · </span>}
          {x.text}
        </span>
      ))}
    </p>
  );
}

// ---------------------------------------------------------------------------
// (b) The four tiles
// ---------------------------------------------------------------------------

/* THE FOUR KPI TILES, COMPACT (user 2026-09-30) — a plain bordered block,
   left-aligned, one short line each, instead of the profile's centred Card
   tiles: the row now costs ~64px rather than ~120px of the screen. */
const TILE = "min-w-0 rounded-xl border border-border bg-surface px-3 py-2";

type QuoteLine = { quote: string; change: string; tone: string };

function QuoteSub({ q }: { q?: QuoteLine | null }) {
  if (!q) return null;
  return (
    <Truncated text={`Quote ${q.quote} · ${q.change}`} className="text-[11px] text-muted-foreground">
      Quote {q.quote} · <span className={q.tone}>{q.change}</span>
    </Truncated>
  );
}

function Tile({ label, value, sub, tone, quote }: { label: string; value: string; sub: string; tone?: string; quote?: QuoteLine | null }) {
  return (
    <div className={TILE}>
      <div className="text-[11px] font-semibold text-muted-foreground">{label}</div>
      <Truncated text={value} className={cn("text-base font-bold leading-6 tabular-nums", tone)} />
      <div className="text-[11px] text-muted-foreground">{sub}</div>
      <QuoteSub q={quote} />
    </div>
  );
}

/**
 * NET MARGIN AS A RING — a METER, as the profile's completeness rings are: the
 * fill is the margin on a 0–30% scale (the 15% line at half way), green at or
 * above the line and amber below, and the words say which.
 */
function MarginTile({ pct, quote }: { pct: Fig; quote?: QuoteLine | null }) {
  const R = 26;
  const C = 2 * Math.PI * R;
  const ok = !isRefusal(pct) && pct >= MARGIN_TARGET_PCT;
  const frac = isRefusal(pct) ? 0 : Math.max(0, Math.min(1, pct / (MARGIN_TARGET_PCT * 2)));
  return (
    <div className={cn(TILE, "flex items-center gap-2.5")}>
      <svg viewBox="0 0 64 64" className="size-10 shrink-0 -rotate-90" aria-hidden>
        <circle cx="32" cy="32" r={R} fill="none" strokeWidth="9" className="stroke-surface-muted" />
        <circle
          cx="32"
          cy="32"
          r={R}
          fill="none"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={`${frac * C} ${C}`}
          className={ok ? "stroke-success" : "stroke-warning"}
        />
      </svg>
      <div className="min-w-0">
        <div className="text-[11px] font-semibold text-muted-foreground">Net margin</div>
        <div className={cn("text-base font-bold leading-6 tabular-nums", isRefusal(pct) ? "text-warning" : ok ? "text-success" : "text-warning")}>
          {isRefusal(pct) ? "—" : `${fmtFixed(pct, 1)}%`}
        </div>
        <Truncated
          text={isRefusal(pct) ? pct.refused : ok ? `above ${MARGIN_TARGET_PCT}% line` : `below ${MARGIN_TARGET_PCT}% line`}
          className={cn("text-[11px]", isRefusal(pct) ? "text-warning" : ok ? "text-success" : "text-warning")}
        />
        <QuoteSub q={quote} />
      </div>
    </div>
  );
}

/** Sales value · Total cost · Profit · Net margin — with the quote under each when there is one. */
export function BudgetTiles({ totals, qty, view }: { totals: BudgetTotals; qty: Fig | null; view?: QuoteView | null }) {
  const profit = suppressedRefusal(totals.profit, totals);
  const pct = suppressedRefusal(totals.profitPct, totals);
  const selling = view?.row("selling");
  const total = view?.row("total");
  const margin = view?.row("margin");
  const pc = (d: Fig) => arrowText(d, (n) => fmtMoney(n));
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <Tile
        label="Sales value"
        value={figText(totals.sales)}
        sub={perPcText(perPiece(totals.sales, qty))}
        tone="text-primary"
        quote={selling ? { quote: money(selling.v0), change: pc(selling.delta), tone: changeTone(selling.delta, true) } : null}
      />
      <Tile
        label="Total cost"
        value={figText(totals.cost)}
        sub={perPcText(perPiece(totals.cost, qty))}
        quote={total ? { quote: money(total.v0), change: pc(total.delta), tone: changeTone(total.delta, false) } : null}
      />
      <Tile
        label="Profit"
        value={figText(profit)}
        sub={perPcText(perPiece(profit, qty))}
        tone={signTone(profit)}
        /* Profit's change is RUPEES ON THE ORDER — what the MD gives up or gains. */
        quote={
          view
            ? { quote: money(view.profit.quote), change: pc(view.profit.deltaOrder), tone: changeTone(view.profit.deltaOrder, true) }
            : null
        }
      />
      <MarginTile
        pct={pct}
        quote={
          margin
            ? {
                quote: isRefusal(margin.v0) ? "—" : `${fmtFixed(margin.v0, 1)}%`,
                change: arrowText(margin.delta, (n) => `${fmtFixed(n, 1)} pts`),
                tone: changeTone(margin.delta, true),
              }
            : null
        }
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// (e) + (f) The Cost Lines, and what is priced above the sample
// ---------------------------------------------------------------------------

/**
 * EVERY COST SOURCE WITH ITS CHART GROUP — amount, % of sales, per piece, and
 * with a quote, "Quote /pc" and "vs Quote" per head. A head the sample costing
 * cannot split (`SOURCE_NOT_SPLIT`) prints "—" with the reason in its title,
 * never a guess. A head the sample prices and the budget does not carries a
 * row too, so the quote column adds up to the quote's total.
 *
 * A TABLE FROM `sm`, ONE CARD PER HEAD BELOW IT (approved phone layout): seven
 * columns do not fit a phone, and nothing is dropped there.
 */
export function CostLinesCard({
  totals,
  qty,
  view,
  causes,
}: {
  totals: BudgetTotals;
  qty: Fig | null;
  view?: QuoteView | null;
  causes?: SampleCauses | null;
}) {
  const sales = totals.sales;
  const salesKnown = typeof sales === "number" && sales > 0;
  const share = (v: Fig) => (isRefusal(v) ? "—" : salesKnown ? `${fmtFixed((v / (sales as number)) * 100)}%` : "—");
  const quoteOf = (k: BudgetSource): number | null | undefined =>
    view ? (k === "income" ? undefined : view.bySource[k as SampleSourceKey]) : undefined;
  const lines = (Object.keys(BUDGET_SOURCE_LABELS) as BudgetSource[])
    .filter((k) => k !== "income")
    .filter((k) => totals.costBySource[k] !== 0 || ((quoteOf(k) ?? 0) as number) > 0)
    .map((k) => {
      const amount = totals.costBySource[k];
      const pc = perPiece(amount, qty);
      const q = quoteOf(k);
      const vs: Fig | null = q == null ? null : isRefusal(pc) ? pc : Math.round((pc - q) * 100) / 100;
      return { key: k, amount, pc, quote: q, vs };
    });
  const totalRow = view?.row("total");
  const notSplit = (k: BudgetSource) => SOURCE_NOT_SPLIT[k as SampleSourceKey];
  const vsCell = (vs: Fig | null) =>
    vs == null ? "—" : isRefusal(vs) ? "—" : vs === 0 ? "same" : `${vs > 0 ? "+" : "−"}${fmtFixed(Math.abs(vs))}`;

  return (
    <Card>
      <CardBody className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Cost Lines</h2>

        {/* ── sm and up: the table ── */}
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-[11px] uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="py-1.5 pr-3 text-left font-semibold">Head</th>
                <th scope="col" className="px-3 py-1.5 text-left font-semibold">Group</th>
                <th scope="col" className="px-3 py-1.5 text-right font-semibold">Amount</th>
                <th scope="col" className="px-3 py-1.5 text-right font-semibold">% sales</th>
                <th scope="col" className={cn("py-1.5 text-right font-semibold", view ? "px-3" : "pl-3")}>Per pc</th>
                {view && (
                  <>
                    <th scope="col" className="px-3 py-1.5 text-right font-semibold">Quote /pc</th>
                    <th scope="col" className="py-1.5 pl-3 text-right font-semibold">vs Quote</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {lines.map((l) => (
                <tr key={l.key} className="border-b border-border/60">
                  <th scope="row" className="py-1.5 pr-3 text-left font-normal">{BUDGET_SOURCE_LABELS[l.key]}</th>
                  <td className="px-3 py-1.5 text-muted-foreground">{bucketLabelOfSource(l.key) ?? "—"}</td>
                  <td className={cn("px-3 py-1.5 text-right", isRefusal(l.amount) && "text-danger")}>{figText(l.amount)}</td>
                  <td className="px-3 py-1.5 text-right">{share(l.amount)}</td>
                  <td className={cn("py-1.5 text-right", view ? "px-3" : "pl-3")}>{figText(l.pc)}</td>
                  {view && (
                    <>
                      <td className="px-3 py-1.5 text-right text-muted-foreground" title={l.quote == null ? notSplit(l.key) : undefined}>
                        {l.quote == null ? "—" : fmtFixed(l.quote)}
                      </td>
                      <td className={cn("py-1.5 pl-3 text-right", changeTone(l.vs ?? { refused: "" }, false))} title={l.quote == null ? notSplit(l.key) : undefined}>
                        {vsCell(l.vs)}
                      </td>
                    </>
                  )}
                </tr>
              ))}
              <tr className="bg-surface-muted font-semibold">
                <th scope="row" className="py-1.5 pr-3 text-left">Total cost</th>
                <td className="px-3 py-1.5" />
                <td className="px-3 py-1.5 text-right">{figText(totals.cost)}</td>
                <td className="px-3 py-1.5 text-right">{share(totals.cost)}</td>
                <td className={cn("py-1.5 text-right", view ? "px-3" : "pl-3")}>{figText(perPiece(totals.cost, qty))}</td>
                {view && (
                  <>
                    <td className="px-3 py-1.5 text-right">{totalRow && !isRefusal(totalRow.v0) ? fmtFixed(totalRow.v0) : "—"}</td>
                    <td className={cn("py-1.5 pl-3 text-right", changeTone(totalRow?.delta ?? { refused: "" }, false))}>
                      {vsCell(totalRow?.delta ?? null)}
                    </td>
                  </>
                )}
              </tr>
            </tbody>
          </table>
        </div>

        {/* ── phone: one card per head ── */}
        <ul className="space-y-2 sm:hidden">
          {lines.map((l) => (
            <li key={l.key} className="rounded-lg border border-border px-3 py-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-semibold text-foreground">{BUDGET_SOURCE_LABELS[l.key]}</span>
                <span className="text-sm font-semibold tabular-nums">{figText(l.pc, " / pc")}</span>
              </div>
              <div className="mt-0.5 flex flex-wrap justify-between gap-x-3 text-[11px] text-muted-foreground tabular-nums">
                <span>{bucketLabelOfSource(l.key) ?? "—"}</span>
                <span className={cn(isRefusal(l.amount) && "text-danger")}>{figText(l.amount)}</span>
                <span>{share(l.amount)} of sales</span>
              </div>
              {view && (
                <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                  {l.quote == null ? (
                    <span title={notSplit(l.key)}>Quote — · not split on the sample costing</span>
                  ) : (
                    <>
                      Quote {fmtFixed(l.quote)} / pc · <span className={changeTone(l.vs ?? { refused: "" }, false)}>{vsCell(l.vs)}</span>
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
          <li className="flex items-baseline justify-between rounded-lg bg-surface-muted px-3 py-2 text-sm font-semibold">
            <span>Total cost</span>
            <span className="tabular-nums">{figText(perPiece(totals.cost, qty), " / pc")}</span>
          </li>
        </ul>

        {totals.unpriced.length > 0 && (
          <p className="text-xs text-danger">
            {totals.unpriced.length} cost {totals.unpriced.length === 1 ? "line is" : "lines are"} unpriced and
            excluded from these figures.
          </p>
        )}
        {totals.pending.length > 0 && (
          <p className="text-xs text-danger">
            {totals.pending.length} {totals.pending.length === 1 ? "line is" : "lines are"} waiting on a sales value.
          </p>
        )}
        {view && causes && <PricedAboveSample causes={causes} />}
      </CardBody>
    </Card>
  );
}

/**
 * "PRICED ABOVE THE SAMPLE" — the lines whose rate is not the sample's, the
 * largest four by their effect on a piece, the rest summed, and how many lines
 * still sit at the sample rate. `sampleCausesOf` is the rule.
 */
function PricedAboveSample({ causes }: { causes: SampleCauses }) {
  if (causes.compared === 0) return null;
  const top = causes.lines.slice(0, 4);
  const rest = causes.lines.slice(4);
  const restPc = Math.round(rest.reduce((t, l) => t + l.effectPc, 0) * 100) / 100;
  const eff = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmtMoney(Math.abs(n))} / pc`;
  return (
    <div className="space-y-1.5 border-t border-border pt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Priced above the sample</h3>
        <span className="text-[11px] text-muted-foreground">
          {causes.atSample} of {causes.compared} line{causes.compared === 1 ? "" : "s"} at the sample rate
        </span>
      </div>
      {top.length === 0 ? (
        <p className="text-xs text-muted-foreground">Every line the sample prices is at the sample rate.</p>
      ) : (
        <ul className="space-y-1 text-xs">
          {top.map((l, i) => (
            <li key={i} className="flex items-baseline justify-between gap-3">
              <Truncated text={`${l.label} · ${fmtMoney(l.sample)} → ${fmtMoney(l.budget)}`} className="flex-1">
                {l.label} <span className="text-muted-foreground">· {fmtMoney(l.sample)} → {fmtMoney(l.budget)}</span>
              </Truncated>
              <span className={cn("shrink-0 tabular-nums font-semibold", changeTone(l.effectPc, false))}>{eff(l.effectPc)}</span>
            </li>
          ))}
          {rest.length > 0 && (
            <li className="flex items-baseline justify-between gap-3 text-muted-foreground">
              <span>
                {rest.length} more line{rest.length === 1 ? "" : "s"}
              </span>
              <span className={cn("shrink-0 tabular-nums", changeTone(restPc, false))}>{eff(restPc)}</span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// (g) The Per Piece Summary
// ---------------------------------------------------------------------------

/** Sold at, costs by group, total, profit — per piece sold, with a Quote column when there is one. */
export function PerPieceSummaryCard({
  totals,
  current,
  qty,
  view,
}: {
  totals: BudgetTotals;
  /** The chart's buckets (null when the breakdown refused — the groups are then left out). */
  current: BudgetBreakdown | null;
  qty: Fig | null;
  view?: QuoteView | null;
}) {
  const profit = suppressedRefusal(totals.profit, totals);
  const q = view?.baseline ?? null;
  const qTotal = view?.row("total")?.v0;
  return (
    <Card>
      <CardBody className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">Per Piece Summary</h2>
        <table className="w-full text-sm">
          {view && (
            <thead>
              <tr className="text-[10.5px] uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="text-left font-semibold" />
                <th scope="col" className="text-right font-semibold">Budget</th>
                <th scope="col" className="pl-3 text-right font-semibold">Quote</th>
              </tr>
            </thead>
          )}
          <tbody className="tabular-nums">
            <SummaryGroup title="Sold at" cols={view ? 3 : 2} />
            <SummaryRow label="Sales" value={perPiece(totals.sales, qty)} quote={q ? q.sales : undefined} />
            <SummaryGroup title="Costs" cols={view ? 3 : 2} />
            {current
              ? current.buckets.map((b) => (
                  <SummaryRow
                    key={b.key}
                    label={b.label}
                    value={perPiece(b.amount, qty)}
                    quote={q ? (q.buckets.find((x) => x.key === b.key)?.amount ?? { refused: "—" }) : undefined}
                  />
                ))
              : null}
            <SummaryRow label="Total cost" value={perPiece(totals.cost, qty)} quote={view ? (qTotal ?? { refused: "—" }) : undefined} strong rule />
            <SummaryRow label="Profit" value={perPiece(profit, qty)} quote={q ? q.profit : undefined} strong tone={signTone(profit)} />
          </tbody>
        </table>
        <p className="text-[11px] text-muted-foreground">Per piece sold — the order quantity.</p>
      </CardBody>
    </Card>
  );
}

function SummaryGroup({ title, cols }: { title: string; cols: number }) {
  return (
    <tr>
      <td colSpan={cols} className="pt-2.5 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </td>
    </tr>
  );
}

function SummaryRow({
  label,
  value,
  quote,
  strong = false,
  rule = false,
  tone,
}: {
  label: string;
  value: Fig;
  /** undefined = no Quote column; a refusal prints "—". */
  quote?: Fig;
  strong?: boolean;
  rule?: boolean;
  tone?: string;
}) {
  return (
    <tr className={cn(strong && "font-semibold", tone)}>
      <td className={cn("py-0.5", rule && "border-t border-border pt-1.5")}>{label}</td>
      <td className={cn("py-0.5 text-right", rule && "border-t border-border pt-1.5")}>{figText(value)}</td>
      {quote !== undefined && (
        <td className={cn("py-0.5 pl-3 text-right text-muted-foreground", rule && "border-t border-border pt-1.5")}>
          {isRefusal(quote) ? "—" : fmtFixed(quote)}
        </td>
      )}
    </tr>
  );
}
