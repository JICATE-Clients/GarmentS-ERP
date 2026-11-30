import Link from "next/link";
import { requirePermission } from "@/lib/auth/server";
import {
  getAcceptedOrders,
  type AcceptedOrderRow,
} from "@/lib/orders/garment-processes/service";
import { fmtDate } from "@/lib/format";
import { ListBand } from "@/components/ui/list-band";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Button } from "@/components/ui/button";
import type { PickerItem } from "@/components/masters/record-picker";
import { GarmentProcessFilter } from "./garment-process-filter";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { RowActions } from "@/components/ui/row-actions";
import { rowActionsColumn } from "@/components/ui/row-actions-column";
const columns: Column<AcceptedOrderRow>[] = [
  {
    header: "RE No / Order No",
    cell: (row) => (
      <Link
        href={`/orders/${row.id}/processes`}
        className="font-mono text-xs font-medium text-primary hover:underline"
      >
        {row.order_number ?? "—"}
      </Link>
    ),
  },
  {
    header: "Customer",
    cell: (row) => <span className="text-sm">{row.buyers?.name ?? "—"}</span>,
  },
  {
    header: "SC / Order Dt",
    align: "right",
    cell: (row) => (
      <span className="tabular-nums text-xs text-muted-foreground">
        {fmtDate(row.created_at)}
      </span>
    ),
  },
  {
    header: "Delivery Dt",
    align: "right",
    cell: (row) => (
      <span className="tabular-nums text-xs text-muted-foreground">
        {row.ship_date ? fmtDate(row.ship_date) : "—"}
      </span>
    ),
  },
  {
    header: "Cut Qty",
    align: "right",
    cell: (row) => (
      <span className="tabular-nums text-sm">{row.order_qty ?? 0}</span>
    ),
  },
  {
    header: "Processes",
    align: "right",
    cell: (row) => (
      <Link
        href={`/orders/${row.id}/processes`}
        className="inline-flex items-center gap-1 tabular-nums text-sm text-primary hover:underline"
      >
        {row.process_count}
        <span aria-hidden>→</span>
      </Link>
    ),
  },
  /* View + Edit, the Master Data cluster. Edit is a LINK because this page is a
     SERVER component: an `onEdit` closure cannot cross the RSC boundary, a href can.
     Delete is deliberately absent — no delete action exists for this record, and an
     order is retired through Order Closure, not removed. */
  rowActionsColumn((row) => (
    <RowActions label={row.order_number} editHref={`/orders/${row.id}/processes`} />
  )),
];

export default async function GarmentProcessesSelectorPage({
  searchParams,
}: {
  searchParams: Promise<{ order?: string; status?: string }>;
}) {
  await requirePermission("orders", "view");
  const { order, status } = await searchParams;

  const rows = await getAcceptedOrders({ orderId: order, status });

  // The picker lists every accepted order (unfiltered) so you can switch target.
  const pickerSource = order || status ? await getAcceptedOrders() : rows;
  const pickerItems: PickerItem[] = pickerSource.map((o) => ({
    id: o.id,
    code: o.order_number,
    name: o.buyers?.name ?? "—",
  }));

  return (
    // THE SAMPLE ENTRY BAND (2026-11-30, Orders wave): the order / status finder
    // is the card's toolbar.
    <ListBand
      title="Define Garment Processes for Accepted Orders"
      actions={
        <Link href="/orders">
          <Button variant="outline" size="md">
            ← Garment Orders
          </Button>
        </Link>
      }
      toolbar={
        <GarmentProcessFilter
          orders={pickerItems}
          current={{ order: order ?? null, status: status ?? "" }}
        />
      }
    >
      <DataTable
        columns={withCreatedColumns(columns, rows)}
        rows={rows}
        getKey={(row) => row.id}
        empty="No accepted orders match. Confirm an order first, or clear the filter."
      />
    </ListBand>
  );
}
