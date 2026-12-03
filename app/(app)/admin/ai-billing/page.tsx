import type { ReactNode } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable, type Column } from "@/components/ui/data-table";
import { fmtDateTime, fmtFixed, fmtMoney, fmtNumber } from "@/lib/format";
import { getAiReads, getAiUsageReport, type UsageLine } from "@/lib/ai/billing";
import { AI_FEATURE_LABEL, type AiFeature } from "@/lib/ai/usage";
import { currentMonthIst, isDay, monthEnd, shiftDay, shiftMonth, todayIst } from "@/lib/ai/month";
import { requireProvider } from "@/lib/ai/provider";
import { AiBillingBar } from "./ai-billing-bar";

/**
 * AI Billing — the SOFTWARE PROVIDER's page (0942 · 0945, MD decision 2026-11-27).
 *
 * Provider only (`requireProvider`, lib/ai/provider.ts): not in the menu, and a 404 for
 * everyone outside PROVIDER_ADMIN_EMAILS — the client's Super Admin included.
 *
 * Read as: what the AI cost US (Anthropic, USD at list price, shown in ₹ at today's live rate)
 * against what the CLIENT pays (billable tokens × rate), by feature — or read by read, once a feature is picked.
 */

const usd = (v: number) => `$${fmtFixed(v, 4)}`;
const inr = (v: number | null) => (v == null ? "—" : fmtMoney(v));

/** USD over INR in one cell — the INR line is the muted second line every table tints. */
function Money({ usdValue, inrValue }: { usdValue: number; inrValue: number | null }) {
  return (
    <div className="leading-tight">
      <div className="tabular-nums">{usd(usdValue)}</div>
      <div className="text-xs text-muted-foreground tabular-nums">{inr(inrValue)}</div>
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-lg border bg-card px-4 py-3">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
      {sub ? <div className="text-xs text-muted-foreground tabular-nums">{sub}</div> : null}
    </div>
  );
}

/** `grouped`: each row sums many reads, so it also shows how many and the average cost of one. */
function columns(first: { header: string; cell: (r: UsageLine) => ReactNode }, grouped = false): Column<UsageLine>[] {
  const perRead = (r: UsageLine) =>
    r.calls ? <Money usdValue={r.costUsd / r.calls} inrValue={r.costInr == null ? null : r.costInr / r.calls} /> : "—";
  return [
    first,
    ...(grouped ? [{ header: "Calls", align: "right" as const, cell: (r: UsageLine) => fmtNumber(r.calls) }] : []),
    { header: "Input Tokens", align: "right", cell: (r) => fmtNumber(r.inputTokens) },
    { header: "Output Tokens", align: "right", cell: (r) => fmtNumber(r.outputTokens) },
    { header: "Cache Tokens", align: "right", cell: (r) => fmtNumber(r.cacheTokens) },
    { header: "Billable Tokens", align: "right", cell: (r) => fmtNumber(r.billableTokens) },
    { header: "Our Cost", align: "right", cell: (r) => <Money usdValue={r.costUsd} inrValue={r.costInr} /> },
    ...(grouped ? [{ header: "Per Read", align: "right" as const, cell: perRead }] : []),
    { header: "Client Pays", align: "right", cell: (r) => fmtMoney(r.clientInr) },
    {
      header: "Margin",
      align: "right",
      cell: (r) => <span className={r.marginInr != null && r.marginInr < 0 ? "text-destructive" : undefined}>{inr(r.marginInr)}</span>,
    },
  ];
}

const isTotal = (r: UsageLine) => (r.key === "total" ? "font-semibold" : undefined);

type Search = { from?: string; to?: string; feature?: string };

export default async function AiBillingPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireProvider();
  const sp = await searchParams;
  const today = todayIst();
  const month = currentMonthIst();
  // Default: this month to date. A bad or reversed range falls back rather than erroring.
  let from = isDay(sp.from) ? sp.from : `${month}-01`;
  let to = isDay(sp.to) ? sp.to : today;
  if (from > to) [from, to] = [to, from];
  const feature = sp.feature && sp.feature in AI_FEATURE_LABEL ? (sp.feature as AiFeature) : null;

  const report = await getAiUsageReport(from, to, feature);
  const reads = feature ? await getAiReads(report, feature) : null;
  const { settings, total } = report;
  const lastMonth = shiftMonth(month, -1);

  return (
    <div className="space-y-4">
      <PageHeader title="AI Billing" />
      <AiBillingBar
        from={from}
        to={to}
        feature={feature ?? ""}
        settings={settings}
        features={(Object.keys(AI_FEATURE_LABEL) as AiFeature[]).map((f) => ({ value: f, label: AI_FEATURE_LABEL[f] }))}
        periods={[
          { key: "today", label: "Today", from: today, to: today },
          { key: "7d", label: "Last 7 days", from: shiftDay(today, -6), to: today },
          { key: "month", label: "This month", from: `${month}-01`, to: today },
          { key: "last-month", label: "Last month", from: `${lastMonth}-01`, to: monthEnd(lastMonth) },
        ]}
      />

      <div className="clear-both space-y-4">
        {report.fx == null ? (
          <p className="text-sm text-warning">The live USD rate could not be fetched — rupee cost and margin show — until it can.</p>
        ) : null}
        {report.unpricedModels.length ? (
          <p className="text-sm text-destructive">
            No price on file for {report.unpricedModels.join(", ")} — its cost is not in these totals. Add it to lib/ai/billing.ts.
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Tile label="Calls" value={fmtNumber(total.calls)} sub={`${fmtNumber(report.byDay.length)} days with use`} />
          <Tile label="Input Tokens" value={fmtNumber(total.inputTokens)} sub={`+ ${fmtNumber(total.cacheTokens)} cache`} />
          <Tile label="Output Tokens" value={fmtNumber(total.outputTokens)} />
          <Tile
            label="Our Cost"
            value={usd(total.costUsd)}
            sub={report.fx ? `${inr(total.costInr)} at ₹${report.fx.rate.toFixed(2)}` : inr(total.costInr)}
          />
          <Tile label="Client Pays" value={fmtMoney(total.clientInr)} sub={`${fmtNumber(total.billableTokens)} billable tokens`} />
          <Tile label="Margin" value={inr(total.marginInr)} sub={`×${settings.multiplier} at ₹${settings.price_per_1k} / 1K`} />
        </div>

        {/* All features: one row each. One feature picked: every single read of it. */}
        {reads ? (
          <DataTable
            columns={columns({ header: "Read On", cell: (r) => fmtDateTime(r.label) })}
            rows={reads}
            getKey={(r) => r.key}
            empty="Not used in this range."
          />
        ) : (
          <DataTable
            columns={columns({ header: "Feature", cell: (r) => r.label }, true)}
            rows={[...report.byFeature, total]}
            getKey={(r) => r.key}
            paginate={false}
            rowClassName={isTotal}
          />
        )}
      </div>
    </div>
  );
}
