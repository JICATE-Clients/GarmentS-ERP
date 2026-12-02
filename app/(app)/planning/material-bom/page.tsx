import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { requirePermission, can } from "@/lib/auth/server";
import { listMaterialBoms } from "@/lib/planning/bom-service";
import { fmtDate } from "@/lib/format";
import { ListBand } from "@/components/ui/list-band";
import { DataTable } from "@/components/ui/data-table";
import type { Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import type { StatusTone } from "@/components/ui/status-pill";
import type { MaterialBomRow } from "@/lib/planning/bom-service";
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

const columns: Column<MaterialBomRow>[] = [
  {
    header: "Code",
    cell: (r) => (
      <Link
        href={`/planning/material-bom/${r.id}`}
        className="font-mono text-xs font-medium text-primary hover:underline"
      >
        {r.code ?? "—"}
      </Link>
    ),
  },
  {
    header: "Customer",
    cell: (r) => <span className="text-sm">{r.customer_name ?? "—"}</span>,
  },
  {
    header: "RE No",
    cell: (r) => <span className="text-sm">{r.order_code ?? "—"}</span>,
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
    header: "Date",
    cell: (r) => (
      <span className="tabular-nums text-sm">{fmtDate(r.created_at)}</span>
    ),
  },
];

export default async function MaterialBomPage() {
  await requirePermission("planning", "view");

  const [boms, canCreate] = await Promise.all([
    listMaterialBoms(),
    can("planning", "create"),
  ]);

  return (
    <ListBand
      title="Accessories Plan"
      actions={
        canCreate ? (
          <Link
            href="/planning/material-bom/new"
            className={buttonClasses({ size: "md" })}
          >
            New
          </Link>
        ) : undefined
      }
    >
      <DataTable
        columns={withCreatedColumns(columns, boms)}
        rows={boms}
        getKey={(r) => r.id}
        empty="No material BOMs yet."
      />
    </ListBand>
  );
}
