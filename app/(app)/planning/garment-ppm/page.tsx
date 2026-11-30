import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { requirePermission, can } from "@/lib/auth/server";
import { listGarmentPpms } from "@/lib/planning/ppm-service";
import { fmtDate } from "@/lib/format";
import { ListBand } from "@/components/ui/list-band";
import { DataTable } from "@/components/ui/data-table";
import type { Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import type { StatusTone } from "@/components/ui/status-pill";
import type { GarmentPpmRow } from "@/lib/planning/ppm-types";
import type { PpmStatus } from "@/lib/planning/ppm-types";
import { SOURCING_TYPE_LABELS } from "@/lib/planning/ppm-types";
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

const columns: Column<GarmentPpmRow>[] = [
  {
    header: "Code",
    cell: (r) => (
      <Link
        href={`/planning/garment-ppm/${r.id}`}
        className="font-mono text-xs font-medium text-primary hover:underline"
      >
        {r.code ?? "\u2014"}
      </Link>
    ),
  },
  {
    header: "Record Type",
    cell: (r) => (
      <span className="text-sm capitalize">
        {r.record_type.replace(/_/g, " ")}
      </span>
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
    header: "Date",
    cell: (r) => (
      <span className="tabular-nums text-sm">{fmtDate(r.ppm_date)}</span>
    ),
  },
  {
    header: "Sourcing",
    cell: (r) => (
      <span className="text-sm">
        {SOURCING_TYPE_LABELS[r.sourcing_type] ?? r.sourcing_type}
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

export default async function GarmentPpmPage() {
  await requirePermission("planning", "view");

  const [ppms, canCreate] = await Promise.all([
    listGarmentPpms(),
    can("planning", "create"),
  ]);

  return (
    <ListBand
      title="Garment PPM"
      actions={
        canCreate ? (
          <Link
            href="/planning/garment-ppm/new"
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
        empty="No garment PPM records yet."
      />
    </ListBand>
  );
}
