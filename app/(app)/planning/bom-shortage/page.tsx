import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { requirePermission, can } from "@/lib/auth/server";
import { listBomShortages } from "@/lib/planning/bom-service";
import { fmtDate } from "@/lib/format";
import { ListBand } from "@/components/ui/list-band";
import { DataTable } from "@/components/ui/data-table";
import type { Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import type { StatusTone } from "@/components/ui/status-pill";
import type { BomShortageRow } from "@/lib/planning/bom-service";
import type { BomStatus } from "@/lib/planning/bom-types";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { statusTone } from "@/lib/ui/status-tone";

const BOM_STATUS_LABELS: Record<BomStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  rejected: "Rejected",
};

function bomStatusTone(status: BomStatus): StatusTone {
  return statusTone(status);
}

const columns: Column<BomShortageRow>[] = [
  {
    header: "Code",
    cell: (r) => (
      <Link
        href={`/planning/bom-shortage/${r.id}`}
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
    header: "Order",
    cell: (r) => <span className="text-sm">{r.order_code ?? "\u2014"}</span>,
  },
  {
    header: "Req No",
    cell: (r) => <span className="text-sm">{r.req_no ?? "\u2014"}</span>,
  },
  {
    header: "Req Date",
    cell: (r) => (
      <span className="tabular-nums text-sm">{fmtDate(r.req_date)}</span>
    ),
  },
  {
    header: "Status",
    cell: (r) => (
      <StatusPill tone={bomStatusTone(r.status)}>
        {BOM_STATUS_LABELS[r.status]}
      </StatusPill>
    ),
  },
  {
    header: "Due Date",
    cell: (r) => (
      <span className="tabular-nums text-sm">
        {r.required_date ? fmtDate(r.required_date) : "\u2014"}
      </span>
    ),
  },
];

export default async function BomShortagePage() {
  await requirePermission("planning", "view");

  const [shortages, canCreate] = await Promise.all([
    listBomShortages(),
    can("planning", "create"),
  ]);

  return (
    <ListBand
      title="BOM Shortage"
      actions={
        canCreate ? (
          <Link
            href="/planning/bom-shortage/new"
            className={buttonClasses({ size: "md" })}
          >
            New
          </Link>
        ) : undefined
      }
    >
      <DataTable
        columns={withCreatedColumns(columns, shortages)}
        rows={shortages}
        getKey={(r) => r.id}
        empty="No BOM shortage requisitions yet."
      />
    </ListBand>
  );
}
