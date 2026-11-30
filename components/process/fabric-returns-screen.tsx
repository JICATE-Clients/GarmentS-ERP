"use client";

import { useState } from "react";
import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { ToggleGroup } from "@/components/ui/segmented";
import { ListBand } from "@/components/ui/list-band";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { statusTone } from "@/lib/ui/status-tone";
import { fmtDate, fmtNumber } from "@/lib/format";
import type { FabricReturnRow } from "@/lib/process/fabric-return-service";

type AtProcessor = { id: string; code: string | null; status: string; order_code: string | null; vendor_name: string | null; process_name: string | null; dc_date: string | null };
type View = "out" | "returned";

/**
 * Process ▸ Processing ▸ Fabric Returns (0877) — one table at a time, the receipts screen's shape: the
 * processing DCs still at a processor (Return opens the form), or the returns posted. A return is final:
 * it moved stock and the DC; there is no delete, as on Delivery Return.
 */
export function FabricReturnsScreen({ open, returns, canEdit }: { open: AtProcessor[]; returns: FabricReturnRow[]; canEdit: boolean }) {
  const [view, setView] = useState<View>("out");
  const openColumns: Column<AtProcessor>[] = [
    { header: "DC No", cell: (d) => <span className="font-mono text-sm">{d.code ?? "—"}</span> },
    { header: "DC Date", cell: (d) => <span className="text-sm">{d.dc_date ? fmtDate(d.dc_date) : "—"}</span> },
    { header: "Delivery", cell: (d) => <span className="font-mono text-xs">{d.order_code ?? "—"}</span> },
    { header: "Process", cell: (d) => <span className="text-sm">{d.process_name ?? "—"}</span> },
    { header: "Processor", cell: (d) => <span className="text-sm">{d.vendor_name ?? "—"}</span> },
    { header: "Status", cell: (d) => <StatusPill tone={statusTone(d.status)}>{d.status === "partially_returned" ? "Partly back" : "At processor"}</StatusPill> },
    {
      header: "",
      align: "right",
      cell: (d) =>
        canEdit ? (
          <Link href={`/process/fabric-returns/return/${d.id}`} className={buttonClasses({ size: "sm", variant: "outline" })}>
            Return
          </Link>
        ) : null,
    },
  ];
  const returnColumns: Column<FabricReturnRow>[] = [
    { header: "Return No", cell: (r) => <span className="font-mono text-sm">{r.code ?? "—"}</span> },
    { header: "Date", cell: (r) => <span className="text-sm">{fmtDate(r.return_date)}</span> },
    { header: "DC No", cell: (r) => <span className="font-mono text-xs">{r.dc_code ?? "—"}</span> },
    { header: "Delivery", cell: (r) => <span className="font-mono text-xs">{r.order_code ?? "—"}</span> },
    { header: "Process", cell: (r) => <span className="text-sm">{r.process_name ?? "—"}</span> },
    { header: "Processor", cell: (r) => <span className="text-sm">{r.vendor_name ?? "—"}</span> },
    { header: "Processor DC", cell: (r) => <span className="text-sm">{r.party_dc_no ?? "—"}</span> },
    { header: "Returned (kg)", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.returned_kg)}</span> },
  ];
  return (
    /* THE SAMPLE ENTRY BAND (2026-11-30, "apply the status bar … globally"): the
       At a processor / Returned switch on the band, the table on its card. */
    <ListBand
      title="Fabric Returns"
      status={
        <ToggleGroup<View>
          label="Show"
          value={view}
          onChange={setView}
          options={[
            { value: "out", label: `At a processor (${open.length})` },
            { value: "returned", label: `Returned (${returns.length})` },
          ]}
        />
      }
    >
      {view === "out" ? (
        <DataTable columns={openColumns} rows={open} getKey={(d) => d.id} empty="Nothing is at a processor." />
      ) : (
        <DataTable columns={withCreatedColumns(returnColumns, returns)} rows={returns} getKey={(r) => r.id} empty="No fabric returned unprocessed yet." />
      )}
    </ListBand>
  );
}
