"use client";

import { useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { RowActions } from "@/components/ui/row-actions";
import { useToast } from "@/components/ui/toast";
import { deleteProcessingDelivery } from "@/lib/process/processing-actions";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { FilterBar } from "@/components/ui/filter-bar";
import { ListBand } from "@/components/ui/list-band";
import { ToggleGroup } from "@/components/ui/segmented";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { statusTone } from "@/lib/ui/status-tone";
import { fmtNumber } from "@/lib/format";
import { PROC_STATUS_LABELS, type ProcStatus } from "@/lib/stores/process-types";
import type { ProcessingDeliveryRow } from "@/lib/process/processing-types";

// The process-order screens' own override, kept identical (AGENTS.md "Status colours": a named override).
const PROC_STATUS_TONE_OVERRIDES = { in_process: "warning" } as const;

type View = "all" | "draft" | "out" | "done" | "cancelled";
/** Which switch a delivery sits under: Draft (incl. waiting for the MD) · At Processor · Done · Cancelled. */
const viewOf = (r: ProcessingDeliveryRow): Exclude<View, "all"> =>
  r.status === "draft" ? "draft" : r.status === "cancelled" ? "cancelled" : r.status === "received" || r.status === "closed" ? "done" : "out";

/**
 * THE PROCESSING DELIVERY REGISTER (user 2026-11-17, "continue to build"): the deliveries, with a SEARCH
 * (delivery No, process, processor, RE No, DC No) and a STATUS SWITCH like the other Orders lists —
 * All · Draft (incl. waiting for the MD) · At Processor (issued, in process, partly received) · Done
 * (received, closed) · Cancelled — each with its count. Delivery No opens the delivery's own page.
 */
export function ProcessingDeliveryList({
  rows,
  canDelete = false,
  actions,
}: {
  rows: ProcessingDeliveryRow[];
  canDelete?: boolean;
  /** The band's actions — the page's Add Processing Delivery link. */
  actions?: ReactNode;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [deleting, startDelete] = useTransition();
  const [search, setSearch] = useState("");
  const [view, setView] = useState<View>("all");
  const q = search.trim().toLowerCase();
  const matches = (r: ProcessingDeliveryRow) =>
    !q ||
    [r.code, r.process_name, ...r.chain, r.vendor_name, ...r.re_nos, ...r.dc_codes.map((d) => d.code)]
      .filter(Boolean)
      .some((x) => String(x).toLowerCase().includes(q));
  const searched = rows.filter(matches);
  const shown = view === "all" ? searched : searched.filter((r) => viewOf(r) === view);
  const count = (v: Exclude<View, "all">) => searched.filter((r) => viewOf(r) === v).length;

  /* DELETE — STRICT LIFO (user 2026-11-19, 0873). A sent delivery can be deleted too: its DC is undone
     and the greige goes back to the bin. Only a later stage blocks it — a Processing GRN on it, a close
     that wrote its balance off, or the MD still deciding its rate. Those rows keep the bin GREYED with
     the reason (AGENTS.md "Row actions": hiding is for missing permission only). The server re-checks. */
  const deleteBlocked = (r: ProcessingDeliveryRow): string | null =>
    r.has_grn
      ? "Processing GRN is linked — delete the GRN first"
      : r.status === "closed"
        ? "Closed — its balance was written off"
        : r.status === "draft" && r.rate_approval === "pending"
          ? "Waiting for the MD's rate approval"
          : null;
  const remove = (r: ProcessingDeliveryRow) =>
    startDelete(async () => {
      const res = await deleteProcessingDelivery(r.id);
      if (res.ok) {
        success(
          r.dc_codes.some((d) => d.status !== "draft" && d.status !== "cancelled")
            ? `${res.code ?? "Processing delivery"} deleted — its DC is undone and the fabric is back in its bin`
            : `${res.code ?? "Processing delivery"} deleted`,
        );
        router.refresh();
      } else toastError(res.error);
    });

  const columns: Column<ProcessingDeliveryRow>[] = [
    {
      header: "Delivery No",
      cell: (r) => (
        <Link href={`/process/processing-delivery/${r.id}`} className="font-mono text-sm font-medium text-primary hover:underline">
          {r.code ?? "—"}
        </Link>
      ),
    },
    {
      header: "Process",
      cell: (r) => (
        // Long process / processor names WRAP, so the register fits the pane and Created User, Status and
        // the bin are never behind a sideways scroll (user 2026-11-24).
        <span className="block max-w-[14rem] whitespace-normal text-sm">
          {r.chain.length ? r.chain.join(" → ") : (r.process_name ?? "—")}
          {r.chain.length ? <span className="block text-xs text-muted-foreground">Multiple Process</span> : null}
        </span>
      ),
    },
    { header: "Processor", cell: (r) => <span className="block max-w-[14rem] whitespace-normal text-sm">{r.vendor_name ?? "—"}</span> },
    { header: "RE No", cell: (r) => <span className="font-mono text-xs">{r.re_nos.join(", ") || "—"}</span> },
    { header: "Sent kg", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.sent_kg)}</span> },
    { header: "Received kg", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.received_kg)}</span> },
    {
      header: "DC",
      cell: (r) =>
        r.dc_codes.length ? (
          <span className="flex flex-col text-xs">
            {/* The delivery's sheet (sent · received · loss), once anything has gone out. */}
            <Link href={`/process/processing-analysis/${r.id}`} className="text-primary hover:underline">
              Report
            </Link>
            {r.dc_codes.map((d) => (
              <Link key={d.id} href={`/stores/process-dc/${d.id}/print`} className="font-mono text-primary hover:underline">
                {d.code ?? "DC"}
              </Link>
            ))}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        ),
    },
    {
      header: "Status",
      cell: (r) =>
        r.status === "draft" && r.rate_approval === "pending" ? (
          <StatusPill tone="warning">Pending Rate Approval</StatusPill>
        ) : (
          <StatusPill tone={statusTone(r.status, PROC_STATUS_TONE_OVERRIDES)}>{PROC_STATUS_LABELS[r.status as ProcStatus] ?? r.status}</StatusPill>
        ),
    },
    {
      header: "",
      align: "right",
      cell: (r) => (
        <RowActions
          label={r.code}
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
       status words and Add on the band, the search on the card. */
    <ListBand
      title="Processing Delivery"
      status={
        <ToggleGroup<View>
          label="Show"
          value={view}
          onChange={setView}
          options={[
            { value: "all", label: `All (${searched.length})` },
            { value: "draft", label: `Draft (${count("draft")})` },
            { value: "out", label: `At Processor (${count("out")})` },
            { value: "done", label: `Done (${count("done")})` },
            { value: "cancelled", label: `Cancelled (${count("cancelled")})` },
          ]}
        />
      }
      actions={actions}
      toolbar={
        <FilterBar
          search={search}
          onSearch={setSearch}
          searchPlaceholder="Search delivery, process, processor, RE No or DC No…"
          searchWide
        />
      }
    >
      <DataTable
        columns={withCreatedColumns(columns, shown)}
        rows={shown}
        getKey={(r) => r.id}
        empty={rows.length ? "No delivery matches." : "No processing deliveries yet."}
      />
    </ListBand>
  );
}
