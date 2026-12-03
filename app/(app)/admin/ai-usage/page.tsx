import Link from "next/link";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable, type Column } from "@/components/ui/data-table";
import { fmtMoney, fmtNumber } from "@/lib/format";
import { getClientMonth, type ClientUsageLine } from "@/lib/ai/billing";
import { currentMonthIst, parseMonth } from "@/lib/ai/month";
import { isProvider, requireProvider } from "@/lib/ai/provider";
import { MonthSwitch } from "@/components/ai/month-switch";

/**
 * AI Usage (0942) — the bill AS THE CLIENT WOULD SEE IT: billable tokens and the amount per
 * feature. Only `getClientMonth()` output reaches this page, so the real token count and the
 * multiplier never leave the server. OUR COST is added for the provider login alone (user
 * 2026-12-03), so it stays hidden if this page is ever opened to the client.
 *
 * Provider only FOR NOW (user 2026-11-27) — see lib/ai/provider.ts for how to open it.
 */
export default async function AiUsagePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  await requireProvider();
  const month = parseMonth((await searchParams).month);
  const provider = await isProvider();
  const { lines, total, priceSet } = await getClientMonth(month, provider);
  const inr = (v: number | null | undefined) => (v == null ? "—" : fmtMoney(v));

  const columns: Column<ClientUsageLine>[] = [
    { header: "Feature", cell: (r) => r.label },
    { header: "Uses", align: "right", cell: (r) => fmtNumber(r.calls) },
    { header: "Billable Tokens", align: "right", cell: (r) => fmtNumber(r.billableTokens) },
    ...(provider
      ? [
          { header: "Our Cost", align: "right" as const, cell: (r: ClientUsageLine) => inr(r.costInr) },
          {
            header: "Cost Per Use",
            align: "right" as const,
            cell: (r: ClientUsageLine) => inr(r.calls && r.costInr != null ? r.costInr / r.calls : null),
          },
        ]
      : []),
    {
      header: "Client Pays",
      align: "right",
      cell: (r) => (priceSet ? fmtMoney(r.clientInr) : <span className="text-warning">Not set</span>),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader title="AI Usage" />
      {/* Rises onto the header's line: month on the left, Back on the right. */}
      <div data-beside-header="" className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <MonthSwitch month={month} href="/admin/ai-usage" isCurrent={month === currentMonthIst()} />
        {provider && !priceSet ? (
          <p className="text-sm text-muted-foreground">
            The client price is not set.{" "}
            <Link href="/admin/ai-billing" className="font-medium text-primary hover:underline">
              Set the rate on AI Billing
            </Link>
          </p>
        ) : null}
      </div>
      <section className="clear-both">
        <DataTable
          columns={columns}
          rows={[...lines, total]}
          getKey={(r) => r.key}
          paginate={false}
          rowClassName={(r) => (r.key === "total" ? "font-semibold" : undefined)}
        />
      </section>
    </div>
  );
}
