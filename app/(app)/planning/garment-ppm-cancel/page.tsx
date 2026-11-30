import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { requirePermission, can } from "@/lib/auth/server";
import { listGarmentPpmCancellations } from "@/lib/planning/ppm-service";
import { fmtDate } from "@/lib/format";
import { ListBand } from "@/components/ui/list-band";
import { DataTable } from "@/components/ui/data-table";
import type { Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import type { StatusTone } from "@/components/ui/status-pill";
import type { GarmentPpmCancellation } from "@/lib/planning/ppm-types";
import type { PpmStatus } from "@/lib/planning/ppm-types";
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

const columns: Column<GarmentPpmCancellation>[] = [
  {
    header: "Code",
    cell: (r) => (
      <Link
        href={`/planning/garment-ppm-cancel/${r.id}`}
        className="font-mono text-xs font-medium text-primary hover:underline"
      >
        {r.code ?? "\u2014"}
      </Link>
    ),
  },
  {
    header: "PPM Code",
    cell: (r) => (
      <span className="font-mono text-sm">{r.ppm_code ?? "\u2014"}</span>
    ),
  },
  {
    header: "Customer",
    cell: (r) => (
      <span className="text-sm">{r.customer_name ?? "\u2014"}</span>
    ),
  },
  {
    header: "Date",
    cell: (r) => (
      <span className="tabular-nums text-sm">{fmtDate(r.cancel_date)}</span>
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

export default async function GarmentPpmCancelPage() {
  await requirePermission("planning", "view");

  const [cancellations, canCreate] = await Promise.all([
    listGarmentPpmCancellations(),
    can("planning", "create"),
  ]);

  return (
    <ListBand
      title="Garment PPM Cancel"
      actions={
        canCreate ? (
          <Link
            href="/planning/garment-ppm-cancel/new"
            className={buttonClasses({ size: "md" })}
          >
            New
          </Link>
        ) : undefined
      }
    >
      <DataTable
        columns={withCreatedColumns(columns, cancellations)}
        rows={cancellations}
        getKey={(r) => r.id}
        empty="No garment PPM cancellation records yet."
      />
    </ListBand>
  );
}
