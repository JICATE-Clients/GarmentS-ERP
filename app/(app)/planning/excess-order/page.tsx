import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { requirePermission, can } from "@/lib/auth/server";
import { listExcessOrders } from "@/lib/planning/material-planning-service";
import { fmtDate } from "@/lib/format";
import { ListBand } from "@/components/ui/list-band";
import { DataTable } from "@/components/ui/data-table";
import type { Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import type { StatusTone } from "@/components/ui/status-pill";
import type { ExcessOrder } from "@/lib/planning/material-planning-types";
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

const columns: Column<ExcessOrder>[] = [
  {
    header: "Code",
    cell: (r) => (
      <Link
        href={`/planning/excess-order/${r.id}`}
        className="font-mono text-xs font-medium text-primary hover:underline"
      >
        {r.code ?? "\u2014"}
      </Link>
    ),
  },
  {
    header: "PPM Code",
    cell: (r) => <span className="text-sm">{r.ppm_code ?? "\u2014"}</span>,
  },
  {
    header: "Customer",
    cell: (r) => (
      <span className="text-sm">{r.customer_name ?? "\u2014"}</span>
    ),
  },
  {
    header: "SQ No",
    cell: (r) => <span className="text-sm">{r.sq_no ?? "\u2014"}</span>,
  },
  {
    header: "Date",
    cell: (r) => (
      <span className="tabular-nums text-sm">{fmtDate(r.req_date)}</span>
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

export default async function ExcessOrderPage() {
  await requirePermission("planning", "view");

  const [orders, canCreate] = await Promise.all([
    listExcessOrders(),
    can("planning", "create"),
  ]);

  return (
    <ListBand
      title="Excess Order"
      actions={
        canCreate ? (
          <Link
            href="/planning/excess-order/new"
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
        empty="No excess order records yet."
      />
    </ListBand>
  );
}
