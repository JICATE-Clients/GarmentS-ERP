"use client";

import { useState } from "react";
import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { ToggleGroup } from "@/components/ui/segmented";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { statusTone } from "@/lib/ui/status-tone";
import { fmtDate, fmtNumber } from "@/lib/format";

export type ToReceive = { id: string; code: string | null; status: string; order_code: string | null; vendor_name: string | null; process_name: string | null; dc_date: string | null };
export type ReceiptRow = {
  id: string;
  code: string | null;
  receipt_date: string | null;
  dc_code: string | null;
  order_code: string | null;
  vendor_name: string | null;
  process_name: string | null;
  received_kg: number;
  loss_kg: number;
  created_at: string;
  created_by: string | null;
};
type View = "waiting" | "received";

/**
 * ONE TABLE, A SWITCH ABOVE IT (user 2026-11-17, screenshot 4244: "why it's showing two sections"). The
 * DCs still at a processor and the receipts already posted were two stacked tables; now one at a time,
 * switched like the Knitting Orders list — "Waiting to come back (n) · Received (n)". It opens on
 * Waiting when anything is out, else on Received.
 */
export function ProcessingReceiptsScreen({ open, receipts, canEdit }: { open: ToReceive[]; receipts: ReceiptRow[]; canEdit: boolean }) {
  const [view, setView] = useState<View>(open.length ? "waiting" : "received");

  const openColumns: Column<ToReceive>[] = [
    { header: "DC No", cell: (d) => <span className="font-mono text-sm">{d.code ?? "—"}</span> },
    { header: "DC Date", cell: (d) => <span className="text-sm">{d.dc_date ? fmtDate(d.dc_date) : "—"}</span> },
    { header: "Delivery", cell: (d) => <span className="font-mono text-xs">{d.order_code ?? "—"}</span> },
    { header: "Process", cell: (d) => <span className="text-sm">{d.process_name ?? "—"}</span> },
    { header: "Processor", cell: (d) => <span className="text-sm">{d.vendor_name ?? "—"}</span> },
    { header: "Status", cell: (d) => <StatusPill tone={statusTone(d.status)}>{d.status === "partially_returned" ? "Partly received" : "At processor"}</StatusPill> },
    {
      header: "",
      align: "right",
      cell: (d) =>
        canEdit ? (
          <Link href={`/process/processing-receipts/receive/${d.id}`} className={buttonClasses({ size: "sm", variant: "outline" })}>
            Receive
          </Link>
        ) : null,
    },
  ];
  const receiptColumns: Column<ReceiptRow>[] = [
    { header: "GRN No", cell: (r) => <span className="font-mono text-sm">{r.code ?? "—"}</span> },
    { header: "Date", cell: (r) => <span className="text-sm">{r.receipt_date ? fmtDate(r.receipt_date) : "—"}</span> },
    { header: "DC No", cell: (r) => <span className="font-mono text-xs">{r.dc_code ?? "—"}</span> },
    { header: "Delivery", cell: (r) => <span className="font-mono text-xs">{r.order_code ?? "—"}</span> },
    { header: "Process", cell: (r) => <span className="text-sm">{r.process_name ?? "—"}</span> },
    { header: "Processor", cell: (r) => <span className="text-sm">{r.vendor_name ?? "—"}</span> },
    { header: "Received (kg)", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.received_kg)}</span> },
    { header: "Loss (kg)", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.loss_kg)}</span> },
  ];

  return (
    <div className="space-y-3">
      <ToggleGroup<View>
        label="Show"
        value={view}
        onChange={setView}
        options={[
          { value: "waiting", label: `Waiting to come back (${open.length})` },
          { value: "received", label: `Received (${receipts.length})` },
        ]}
      />
      {view === "waiting" ? (
        <DataTable columns={openColumns} rows={open} getKey={(d) => d.id} empty="Nothing is at a processor." />
      ) : (
        <DataTable columns={withCreatedColumns(receiptColumns, receipts)} rows={receipts} getKey={(r) => r.id} empty="No processed fabric received yet." />
      )}
    </div>
  );
}
