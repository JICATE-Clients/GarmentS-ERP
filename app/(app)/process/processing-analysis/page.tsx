import { requirePermission } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { getProcessingAnalysis } from "@/lib/process/processing-service";
import { ProcessingAnalysisList } from "@/components/process/processing-analysis-list";

/**
 * Process ▸ Processing ▸ Processing Analysis — spec §1 "Processing Analysis Ledger": per delivery, the
 * kg sent, used by the processor, received back, still at the vendor, the loss and its % against the
 * allowed — the order's own, or a chain's steps COMPOUNDED (3 % then 2 % allows 4.94 %). Red past it.
 * Searched and switched (All · Over Allowed · Still at Processor · Closed) in `ProcessingAnalysisList`.
 */
export default async function ProcessingAnalysisPage() {
  await requirePermission("stores", "view");
  const rows = await getProcessingAnalysis();
  return (
    <div className="space-y-4">
      <PageHeader title="Processing Analysis" description="Sent, received and lost at each processor — against the allowed loss (a chain's steps compounded)" />
      <ProcessingAnalysisList rows={rows} />
    </div>
  );
}
