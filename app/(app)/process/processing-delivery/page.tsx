import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePermission, can } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { buttonClasses } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { statusTone } from "@/lib/ui/status-tone";
import { fmtNumber } from "@/lib/format";
import { PROC_STATUS_LABELS, type ProcStatus } from "@/lib/stores/process-types";
import { listProcessingDeliveries } from "@/lib/process/processing-service";
import type { ProcessingDeliveryRow } from "@/lib/process/processing-types";

// The process-order screen's own override, kept identical (AGENTS.md "Status colours": a named override).
const PROC_STATUS_TONE_OVERRIDES = { in_process: "warning" } as const;

/**
 * Process ▸ Processing ▸ Processing Delivery (DC) — spec "Dyeing & Processing Delivery Module" §2.1
 * (user 2026-11-17). Every delivery raised for a fabric process after knitting: dyeing, heat setting,
 * compacting, printing … — single or a chain. Opening one shows its order page (issue, the MD's answer,
 * its DCs); the old Stores ▸ Processing ▸ Process Orders list lands here (decision S2).
 */
export default async function ProcessingDeliveryPage() {
  await requirePermission("stores", "view");
  const [rows, canCreate] = await Promise.all([listProcessingDeliveries(), can("stores", "create")]);
  const columns: Column<ProcessingDeliveryRow>[] = [
    {
      header: "Delivery No",
      cell: (r) => (
        <Link href={`/process/processing-delivery/${r.id}`} className="font-mono text-sm font-medium text-primary hover:underline">
          {r.code ?? "—"}
        </Link>
      ),
    },
    {
      header: "Process",
      cell: (r) => (
        <span className="text-sm">
          {r.chain.length ? r.chain.join(" → ") : (r.process_name ?? "—")}
          {r.chain.length ? <span className="block text-xs text-muted-foreground">Multiple Process</span> : null}
        </span>
      ),
    },
    { header: "Processor", cell: (r) => <span className="text-sm">{r.vendor_name ?? "—"}</span> },
    { header: "RE No", cell: (r) => <span className="font-mono text-xs">{r.re_nos.join(", ") || "—"}</span> },
    { header: "Sent (kg)", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.sent_kg)}</span> },
    { header: "Received (kg)", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.received_kg)}</span> },
    {
      header: "DC",
      cell: (r) =>
        r.dc_codes.length ? (
          <span className="flex flex-col text-xs">
            {/* The delivery's sheet (sent · received · loss), once anything has gone out. */}
            <Link href={`/process/processing-analysis/${r.id}`} className="text-primary hover:underline">
              Report
            </Link>
            {r.dc_codes.map((d) => (
              <Link key={d.id} href={`/stores/process-dc/${d.id}/print`} className="font-mono text-primary hover:underline">
                {d.code ?? "DC"}
              </Link>
            ))}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      header: "Status",
      cell: (r) =>
        r.status === "draft" && r.rate_approval === "pending" ? (
          <StatusPill tone="warning">Pending Rate Approval</StatusPill>
        ) : (
          <StatusPill tone={statusTone(r.status, PROC_STATUS_TONE_OVERRIDES)}>{PROC_STATUS_LABELS[r.status as ProcStatus] ?? r.status}</StatusPill>
        ),
    },
  ];
  return (
    <div className="space-y-4">
      <PageHeader
        title="Processing Delivery"
        description="Fabric sent to a processor — dyeing, heat setting, compacting, printing — one process or a chain, one DC"
        actions={
          canCreate ? (
            <Link href="/process/processing-delivery/new" className={buttonClasses({ size: "md" })}>
              <Plus className="h-4 w-4" aria-hidden />
              Add Processing Delivery
            </Link>
          ) : null
        }
      />
      <DataTable columns={withCreatedColumns(columns, rows)} rows={rows} getKey={(r) => r.id} empty="No processing deliveries yet." />
    </div>
  );
}
