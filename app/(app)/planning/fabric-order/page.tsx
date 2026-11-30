import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { requirePermission, can } from "@/lib/auth/server";
import { listFabricOrders } from "@/lib/planning/material-planning-service";
import { fmtDate, fmtMoney } from "@/lib/format";
import { ListBand } from "@/components/ui/list-band";
import { DataTable } from "@/components/ui/data-table";
import type { Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import type { StatusTone } from "@/components/ui/status-pill";
import type { FabricOrderRow } from "@/lib/planning/material-planning-types";
import type { MpStatus } from "@/lib/planning/material-planning-types";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { statusTone } from "@/lib/ui/status-tone";

const MP_STATUS_LABELS: Record<MpStatus, string> = {
  draft: "Draft",
  submitted: "Submitted",
  approved: "Approved",
  rejected: "Rejected",
};

function mpStatusTone(status: MpStatus): StatusTone {
  return statusTone(status);
}

const columns: Column<FabricOrderRow>[] = [
  {
    header: "Code",
    cell: (r) => (
      <Link
        href={`/planning/fabric-order/${r.id}`}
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
    header: "Order No",
    cell: (r) => <span className="text-sm">{r.order_no ?? "\u2014"}</span>,
  },
  {
    header: "Order Date",
    cell: (r) => (
      <span className="tabular-nums text-sm">{fmtDate(r.order_date)}</span>
    ),
  },
  {
    header: "Ship Type",
    cell: (r) => <span className="text-sm">{r.ship_type ?? "\u2014"}</span>,
  },
  {
    header: "Gross Value",
    cell: (r) => (
      <span className="tabular-nums text-sm">{fmtMoney(r.gross_value)}</span>
    ),
  },
  {
    header: "Status",
    cell: (r) => (
      <StatusPill tone={mpStatusTone(r.status)}>
        {MP_STATUS_LABELS[r.status]}
      </StatusPill>
    ),
  },
];

export default async function FabricOrderPage() {
  await requirePermission("planning", "view");

  const [orders, canCreate] = await Promise.all([
    listFabricOrders(),
    can("planning", "create"),
  ]);

  return (
    <ListBand
      title="Fabric Order"
      actions={
        canCreate ? (
          <Link
            href="/planning/fabric-order/new"
            className={buttonClasses({ size: "md" })}
          >
            New
          </Link>
        ) : undefined
      }
    >
      <DataTable
        columns={withCreatedColumns(columns, orders)}
        rows={orders}
        getKey={(r) => r.id}
        empty="No fabric order records yet."
      />
    </ListBand>
  );
}
