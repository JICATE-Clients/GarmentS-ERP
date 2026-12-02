import Link from "next/link";
import { requirePermission, can } from "@/lib/auth/server";
import { listRfqs, getBudgetsForPicker } from "@/lib/purchase/po-service";
import { fmtDate } from "@/lib/format";
import { DataTable } from "@/components/ui/data-table";
import type { Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import type { StatusTone } from "@/components/ui/status-pill";
import { RfqRegister } from "./rfq-register";
import type { Rfq, RfqStatus } from "@/lib/purchase/types";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { statusTone } from "@/lib/ui/status-tone";

const RFQ_STATUS_TONE_OVERRIDES = {
  // Open is a live document here, already in motion, not an untouched one (was info before the shared table, kept).
  open: "info",
  awarded: "success", // this module's own word — not in the shared table
} as const;

function rfqStatusTone(status: RfqStatus): StatusTone {
  return statusTone(status, RFQ_STATUS_TONE_OVERRIDES);
}

const RFQ_STATUS_LABELS: Record<RfqStatus, string> = {
  open: "Open",
  closed: "Closed",
  awarded: "Awarded",
};

const columns: Column<Rfq>[] = [
  {
    header: "Code",
    cell: (r) => (
      <Link
        href={`/purchase/rfq/${r.id}`}
        className="font-mono text-xs font-medium text-primary hover:underline"
      >
        {r.code ?? "—"}
      </Link>
    ),
  },
  {
    header: "Title",
    cell: (r) => <span className="text-sm">{r.title}</span>,
  },
  {
    header: "Status",
    cell: (r) => (
      <StatusPill tone={rfqStatusTone(r.status)}>
        {RFQ_STATUS_LABELS[r.status]}
      </StatusPill>
    ),
  },
  {
    header: "Created",
    cell: (r) => (
      <span className="tabular-nums text-sm">{fmtDate(r.created_at)}</span>
    ),
  },
];

export default async function RfqPage() {
  await requirePermission("materials_purchase", "view");

  const [rfqs, budgets, canCreate] = await Promise.all([
    listRfqs(),
    getBudgetsForPicker(),
    can("materials_purchase", "create"),
  ]);

  return (
    <RfqRegister budgets={budgets} canCreate={canCreate}>
      <DataTable
        columns={withCreatedColumns(columns, rfqs)}
        rows={rfqs}
        getKey={(r) => r.id}
        empty="No RFQs yet."
      />
    </RfqRegister>
  );
}
