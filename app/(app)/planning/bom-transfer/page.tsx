import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { requirePermission, can } from "@/lib/auth/server";
import { listBomTransfers } from "@/lib/planning/bom-service";
import { fmtDate } from "@/lib/format";
import { ListBand } from "@/components/ui/list-band";
import { DataTable } from "@/components/ui/data-table";
import type { Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import type { StatusTone } from "@/components/ui/status-pill";
import type { BomTransferRow } from "@/lib/planning/bom-service";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { statusTone } from "@/lib/ui/status-tone";

type TransferStatus = "draft" | "submitted" | "approved";

const TRANSFER_STATUS_LABELS: Record<TransferStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
};

function transferStatusTone(status: TransferStatus): StatusTone {
  return statusTone(status);
}

const columns: Column<BomTransferRow>[] = [
  {
    header: "Code",
    cell: (r) => (
      <Link
        href={`/planning/bom-transfer/${r.id}`}
        className="font-mono text-xs font-medium text-primary hover:underline"
      >
        {r.code ?? "\u2014"}
      </Link>
    ),
  },
  {
    header: "Customer",
    cell: (r) => <span className="text-sm">{r.customer_name ?? "\u2014"}</span>,
  },
  {
    header: "From",
    cell: (r) => <span className="text-sm">{r.transfer_from ?? "\u2014"}</span>,
  },
  {
    header: "To",
    cell: (r) => <span className="text-sm">{r.transfer_to ?? "\u2014"}</span>,
  },
  {
    header: "Status",
    cell: (r) => (
      <StatusPill tone={transferStatusTone(r.status)}>
        {TRANSFER_STATUS_LABELS[r.status]}
      </StatusPill>
    ),
  },
  {
    header: "Date",
    cell: (r) => (
      <span className="tabular-nums text-sm">{fmtDate(r.created_at)}</span>
    ),
  },
];

export default async function BomTransferPage() {
  await requirePermission("planning", "view");

  const [transfers, canCreate] = await Promise.all([
    listBomTransfers(),
    can("planning", "create"),
  ]);

  return (
    <ListBand
      title="BOM Transfer"
      actions={
        canCreate ? (
          <Link
            href="/planning/bom-transfer/new"
            className={buttonClasses({ size: "md" })}
          >
            New
          </Link>
        ) : undefined
      }
    >
      <DataTable
        columns={withCreatedColumns(columns, transfers)}
        rows={transfers}
        getKey={(r) => r.id}
        empty="No BOM transfers yet."
      />
    </ListBand>
  );
}
