import { PageHeader } from "@/components/ui/page-header";
import { DataTable, type Column } from "@/components/ui/data-table";
import { fmtMoney, fmtNumber } from "@/lib/format";
import { getClientMonth, type ClientUsageLine } from "@/lib/ai/billing";
import { currentMonthIst, parseMonth } from "@/lib/ai/month";
import { requireProvider } from "@/lib/ai/provider";
import { MonthSwitch } from "@/components/ai/month-switch";

/**
 * AI Usage (0942) — the bill AS THE CLIENT WOULD SEE IT: billable tokens and the amount per
 * feature, nothing else. Only `getClientMonth()` output reaches this page, so the real token
 * count, the multiplier and our cost never leave the server.
 *
 * Provider only FOR NOW (user 2026-11-27) — see lib/ai/provider.ts for how to open it.
 */
export default async function AiUsagePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  await requireProvider();
  const month = parseMonth((await searchParams).month);
  const { lines, total } = await getClientMonth(month);

  const columns: Column<ClientUsageLine>[] = [
    { header: "Feature", cell: (r) => r.label },
    { header: "Uses", align: "right", cell: (r) => fmtNumber(r.calls) },
    { header: "Tokens", align: "right", cell: (r) => fmtNumber(r.billableTokens) },
    { header: "Amount", align: "right", cell: (r) => fmtMoney(r.clientInr) },
  ];

  return (
    // listing-width: exempt -- a month's bill of a few lines, not a list of records.
    <div className="max-w-[40rem] space-y-4">
      {/* The month rides the header's line beside Back — one row, not two. */}
      <PageHeader
        title="AI Usage"
        actions={<MonthSwitch month={month} href="/admin/ai-usage" isCurrent={month === currentMonthIst()} />}
      />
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
