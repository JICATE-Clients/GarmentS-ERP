import { requirePermission } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { getKnittingReportLines } from "@/lib/process/knitting-report-service";
import { KNIT_REPORTS, type KnitReportKey } from "@/lib/process/knitting-report-types";
import { KnittingReports } from "@/components/process/knitting-reports";

/**
 * One Knitting Report as its own screen (Process ▸ Knitting Reports ▸ <report>). Each child route is a
 * one-line page calling this, so the nine share one read, one filter toolbar and one set of columns.
 */
export async function KnittingReportPage({ report }: { report: KnitReportKey }) {
  await requirePermission("stores", "view");
  const lines = await getKnittingReportLines();
  const meta = KNIT_REPORTS.find((r) => r.key === report);
  return (
    <div className="space-y-4">
      <PageHeader title={meta?.label ?? "Knitting Report"} description={meta?.description} />
      <KnittingReports lines={lines} report={report} />
    </div>
  );
}
