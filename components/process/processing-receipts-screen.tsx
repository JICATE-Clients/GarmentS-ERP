"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RowActions } from "@/components/ui/row-actions";
import { useToast } from "@/components/ui/toast";
import { deleteProcessingReceipt } from "@/lib/process/processing-actions";
import { buttonClasses } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { ToggleGroup } from "@/components/ui/segmented";
import { FilterBar } from "@/components/ui/filter-bar";
import { ListBand } from "@/components/ui/list-band";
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
  /** The delivery's status — a closed one makes its receipts final. */
  order_status: string;
  /** The processor's bill — once it leaves draft the receipt is final. */
  bill_status: string | null;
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
export function ProcessingReceiptsScreen({
  open,
  receipts,
  canEdit,
  canDelete = false,
}: {
  open: ToReceive[];
  receipts: ReceiptRow[];
  canEdit: boolean;
  canDelete?: boolean;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [deleting, startDelete] = useTransition();
  const [view, setView] = useState<View>(open.length ? "waiting" : "received");
  /* THE SAME FILTER ROW AS THE DC REGISTER (user 2026-11-24, "look proper ui"): search + switch in one
     FilterBar, which rises beside ← Back — a bare ToggleGroup sat on a row of its own under it. The
     search narrows both views, and the counts follow it. */
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const hit = (...vals: (string | null)[]) => !q || vals.some((v) => v?.toLowerCase().includes(q));
  const openShown = open.filter((d) => hit(d.code, d.order_code, d.process_name, d.vendor_name));
  const receiptsShown = receipts.filter((r) => hit(r.code, r.dc_code, r.order_code, r.process_name, r.vendor_name));

  /* DELETE — the newest link of the reverse-delete chain (user 2026-11-19, 0873). The receipt's stock
     is reversed and the DC is back at the processor. What the list can know greys the bin with its
     reason; whether the fabric was already issued onward only the server can answer, in its own words. */
  const deleteBlocked = (r: ReceiptRow): string | null =>
    r.order_status === "closed" || r.order_status === "cancelled"
      ? "Its delivery is closed — the receipt is final"
      : r.bill_status && r.bill_status !== "draft"
        ? "The processor's bill is no longer a draft"
        : null;
  const remove = (r: ReceiptRow) =>
    startDelete(async () => {
      const res = await deleteProcessingReceipt(r.id);
      if (res.ok) {
        success(`${res.code ?? "GRN"} deleted — its stock was reversed and the DC is back at the processor`);
        router.refresh();
      } else toastError(res.error);
    });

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
    {
      header: "",
      align: "right",
      cell: (r) => (
        <RowActions
          label={r.code ?? "GRN"}
          view={false}
          canDelete={canDelete}
          onDelete={() => remove(r)}
          deleteDisabledReason={deleteBlocked(r)}
          isPending={deleting}
        />
      ),
    },
  ];

  return (
    /* THE SAMPLE ENTRY BAND (2026-11-30, "apply the status bar … globally"): the
       Waiting / Received switch on the band, the search on the card. */
    <ListBand
      title="Fabric Receipt (GRN)"
      status={
        <ToggleGroup<View>
          label="Show"
          value={view}
          onChange={setView}
          options={[
            { value: "waiting", label: `Waiting to come back (${openShown.length})` },
            { value: "received", label: `Received (${receiptsShown.length})` },
          ]}
        />
      }
      toolbar={
        <FilterBar
          search={search}
          onSearch={setSearch}
          searchPlaceholder="Search GRN, DC, delivery, process or processor…"
          searchWide
        />
      }
    >
      {view === "waiting" ? (
        <DataTable columns={openColumns} rows={openShown} getKey={(d) => d.id} empty={open.length ? "No DC matches." : "Nothing is at a processor."} />
      ) : (
        <DataTable
          columns={withCreatedColumns(receiptColumns, receiptsShown)}
          rows={receiptsShown}
          getKey={(r) => r.id}
          empty={receipts.length ? "No receipt matches." : "No processed fabric received yet."}
        />
      )}
    </ListBand>
  );
}
