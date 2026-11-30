import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { requirePermission, can } from "@/lib/auth/server";
import { listPurchasePpms } from "@/lib/planning/ppm-service";
import { fmtDate, fmtMoney } from "@/lib/format";
import { ListBand } from "@/components/ui/list-band";
import { DataTable } from "@/components/ui/data-table";
import type { Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import type { StatusTone } from "@/components/ui/status-pill";
import type { PurchasePpmRow } from "@/lib/planning/ppm-types";
import type { PpmStatus } from "@/lib/planning/ppm-types";
import { ACK_STATUS_LABELS } from "@/lib/planning/ppm-types";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { statusTone } from "@/lib/ui/status-tone";

const PPM_STATUS_LABELS: Record<PpmStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  rejected: "Rejected",
};

function ppmStatusTone(status: PpmStatus): StatusTone {
  return statusTone(status);
}

const columns: Column<PurchasePpmRow>[] = [
  {
    header: "Code",
    cell: (r) => (
      <Link
        href={`/planning/purchase-ppm/${r.id}`}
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
    header: "Group No",
    cell: (r) => <span className="text-sm">{r.group_no ?? "\u2014"}</span>,
  },
  {
    header: "Date",
    cell: (r) => (
      <span className="tabular-nums text-sm">{fmtDate(r.ppm_date)}</span>
    ),
  },
  {
    header: "Net Value",
    cell: (r) => (
      <span className="tabular-nums text-sm">{fmtMoney(r.net_value)}</span>
    ),
  },
  {
    header: "Ack Status",
    cell: (r) => (
      <span className="text-sm">
        {ACK_STATUS_LABELS[r.ack_status] ?? r.ack_status}
      </span>
    ),
  },
  {
    header: "Status",
    cell: (r) => (
      <StatusPill tone={ppmStatusTone(r.status)}>
        {PPM_STATUS_LABELS[r.status]}
      </StatusPill>
    ),
  },
];

export default async function PurchasePpmPage() {
  await requirePermission("planning", "view");

  const [ppms, canCreate] = await Promise.all([
    listPurchasePpms(),
    can("planning", "create"),
  ]);

  return (
    <ListBand
      title="Purchase PPM"
      actions={
        canCreate ? (
          <Link
            href="/planning/purchase-ppm/new"
            className={buttonClasses({ size: "md" })}
          >
            New
          </Link>
        ) : undefined
      }
    >
      <DataTable
        columns={withCreatedColumns(columns, ppms)}
        rows={ppms}
        getKey={(r) => r.id}
        empty="No purchase PPM records yet."
      />
    </ListBand>
  );
}
