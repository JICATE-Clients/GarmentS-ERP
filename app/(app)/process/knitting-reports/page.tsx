import { requirePermission } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { getKnittingReportLines } from "@/lib/process/knitting-report-service";
import { isKnitReportKey } from "@/lib/process/knitting-report-types";
import { KnittingReports } from "@/components/process/knitting-reports";

/**
 * Process ▸ Knitting ▸ Knitting Reports (client spec "Knitting Report Module", 2026-11-19).
 * Nine views over one read — pending receipt, register, cancellation, pending KO, analysis
 * (detailed / summary / abstract) and the yarn lying at the knitters with its value — behind one
 * filter toolbar. `?r=<report>` opens a given view. Read-only: nothing here writes.
 */
export default async function KnittingReportsPage({ searchParams }: { searchParams: Promise<{ r?: string }> }) {
  await requirePermission("stores", "view");
  const [{ r }, lines] = await Promise.all([searchParams, getKnittingReportLines()]);
  return (
    <div className="space-y-4">
      <PageHeader title="Knitting Reports" description="Fabric pending from the knitters, the order register, cancellations, loss analysis and the yarn lying at each knitter with its value" />
      <KnittingReports lines={lines} initial={isKnitReportKey(r) ? r : "pending-receipt"} />
    </div>
  );
}
