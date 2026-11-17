import Link from "next/link";
import { requirePermission } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable, type Column } from "@/components/ui/data-table";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { StatusPill } from "@/components/ui/status-pill";
import { statusTone } from "@/lib/ui/status-tone";
import { fmtMoney, fmtNumber } from "@/lib/format";
import { PROC_STATUS_LABELS, type ProcStatus } from "@/lib/stores/process-types";
import { getProcessingAnalysis } from "@/lib/process/processing-service";
import type { ProcessingAnalysisRow } from "@/lib/process/processing-types";

const PROC_STATUS_TONE_OVERRIDES = { in_process: "warning" } as const;

/**
 * Process ▸ Processing ▸ Processing Analysis — spec §1 "Processing Analysis Ledger": per delivery, the
 * kg sent, used by the processor, received back, still at the vendor, the loss and its % against the
 * allowed — the order's own, or a chain's steps COMPOUNDED (3 % then 2 % allows 4.94 %). Red past it.
 */
export default async function ProcessingAnalysisPage() {
  await requirePermission("stores", "view");
  const rows = await getProcessingAnalysis();
  const columns: Column<ProcessingAnalysisRow>[] = [
    {
      header: "Delivery",
      cell: (r) => (
        <Link href={`/process/processing-analysis/${r.id}`} className="font-mono text-sm text-primary hover:underline">
          {r.code ?? "—"}
        </Link>
      ),
    },
    { header: "Process", cell: (r) => <span className="text-sm">{r.chain.length ? r.chain.join(" → ") : (r.process_name ?? "—")}</span> },
    { header: "Processor", cell: (r) => <span className="text-sm">{r.vendor_name ?? "—"}</span> },
    { header: "RE No", cell: (r) => <span className="font-mono text-xs">{r.re_nos.join(", ") || "—"}</span> },
    { header: "Sent (kg)", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.sent_kg)}</span> },
    { header: "Received (kg)", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.received_kg)}</span> },
    { header: "At Processor (kg)", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.at_vendor_kg)}</span> },
    {
      header: "Loss",
      align: "right",
      cell: (r) => (
        <span className={`tabular-nums text-sm ${r.over ? "font-semibold text-danger" : ""}`}>
          {fmtNumber(r.loss_kg)} kg{r.loss_pct != null ? ` · ${fmtNumber(r.loss_pct)}%` : ""}
        </span>
      ),
    },
    { header: "Allowed", align: "right", cell: (r) => <span className="tabular-nums text-sm">{r.allowed_pct == null ? "—" : `${fmtNumber(r.allowed_pct)}%`}</span> },
    { header: "Billed", align: "right", cell: (r) => <span className="tabular-nums text-sm">{r.billed ? fmtMoney(r.billed) : "—"}</span> },
    { header: "Status", cell: (r) => <StatusPill tone={statusTone(r.status, PROC_STATUS_TONE_OVERRIDES)}>{PROC_STATUS_LABELS[r.status as ProcStatus] ?? r.status}</StatusPill> },
  ];
  return (
    <div className="space-y-4">
      <PageHeader title="Processing Analysis" description="Sent, received and lost at each processor — against the allowed loss (a chain's steps compounded)" />
      {/* An analysis row carries no created_at, so withCreatedColumns leaves the columns as they are. */}
      <DataTable columns={withCreatedColumns(columns, rows)} rows={rows} getKey={(r) => r.id} empty="No processing delivery has gone out yet." />
    </div>
  );
}
