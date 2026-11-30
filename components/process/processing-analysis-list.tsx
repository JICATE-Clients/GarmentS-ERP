"use client";

import { useState } from "react";
import Link from "next/link";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { FilterBar } from "@/components/ui/filter-bar";
import { ListBand } from "@/components/ui/list-band";
import { ToggleGroup } from "@/components/ui/segmented";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { statusTone } from "@/lib/ui/status-tone";
import { fmtMoney, fmtNumber } from "@/lib/format";
import { PROC_STATUS_LABELS, type ProcStatus } from "@/lib/stores/process-types";
import type { ProcessingAnalysisRow } from "@/lib/process/processing-types";

const PROC_STATUS_TONE_OVERRIDES = { in_process: "warning" } as const;
type View = "all" | "over" | "out" | "closed";

/**
 * PROCESSING ANALYSIS, SEARCHED AND SWITCHED (user 2026-11-17, "continue"): the deliveries' loss against
 * the allowed, with a SEARCH (delivery, process, processor, RE No) and a switch — All · Over Allowed
 * (loss % past the allowed: the ones to chase) · Still at Processor (fabric not all back) · Closed — each
 * with its count. A Delivery No opens that delivery's sheet.
 */
export function ProcessingAnalysisList({ rows }: { rows: ProcessingAnalysisRow[] }) {
  const [search, setSearch] = useState("");
  const [view, setView] = useState<View>("all");
  const q = search.trim().toLowerCase();
  const searched = rows.filter(
    (r) => !q || [r.code, r.process_name, ...r.chain, r.vendor_name, ...r.re_nos].filter(Boolean).some((x) => String(x).toLowerCase().includes(q)),
  );
  const isIn = (r: ProcessingAnalysisRow, v: Exclude<View, "all">) =>
    v === "over" ? r.over : v === "out" ? r.at_vendor_kg > 0.0005 && r.status !== "closed" : r.status === "closed";
  const shown = view === "all" ? searched : searched.filter((r) => isIn(r, view));
  const count = (v: Exclude<View, "all">) => searched.filter((r) => isIn(r, v)).length;

  const columns: Column<ProcessingAnalysisRow>[] = [
    {
      header: "Delivery",
      cell: (r) => (
        <Link href={`/process/processing-analysis/${r.id}`} className="font-mono text-sm text-primary hover:underline">
          {r.code ?? "—"}
        </Link>
      ),
    },
    { header: "Process", cell: (r) => <span className="text-sm">{r.chain.length ? r.chain.join(" → ") : (r.process_name ?? "—")}</span> },
    { header: "Processor", cell: (r) => <span className="text-sm">{r.vendor_name ?? "—"}</span> },
    { header: "RE No", cell: (r) => <span className="font-mono text-xs">{r.re_nos.join(", ") || "—"}</span> },
    { header: "Sent (kg)", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.sent_kg)}</span> },
    { header: "Received (kg)", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.received_kg)}</span> },
    { header: "At Processor (kg)", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.at_vendor_kg)}</span> },
    {
      header: "Loss",
      align: "right",
      cell: (r) => (
        <span className={`tabular-nums text-sm ${r.over ? "font-semibold text-danger" : ""}`}>
          {fmtNumber(r.loss_kg)} kg{r.loss_pct != null ? ` · ${fmtNumber(r.loss_pct)}%` : ""}
        </span>
      ),
    },
    { header: "Allowed", align: "right", cell: (r) => <span className="tabular-nums text-sm">{r.allowed_pct == null ? "—" : `${fmtNumber(r.allowed_pct)}%`}</span> },
    { header: "Billed", align: "right", cell: (r) => <span className="tabular-nums text-sm">{r.billed ? fmtMoney(r.billed) : "—"}</span> },
    { header: "Status", cell: (r) => <StatusPill tone={statusTone(r.status, PROC_STATUS_TONE_OVERRIDES)}>{PROC_STATUS_LABELS[r.status as ProcStatus] ?? r.status}</StatusPill> },
  ];

  return (
    /* THE SAMPLE ENTRY BAND (2026-11-30, "apply the status bar … globally"): the
       status words on the band, the search on the card. */
    <ListBand
      title="Processing Analysis"
      status={
        <ToggleGroup<View>
          label="Show"
          value={view}
          onChange={setView}
          options={[
            { value: "all", label: `All (${searched.length})` },
            { value: "over", label: `Over Allowed (${count("over")})` },
            { value: "out", label: `Still at Processor (${count("out")})` },
            { value: "closed", label: `Closed (${count("closed")})` },
          ]}
        />
      }
      toolbar={
        <FilterBar
          search={search}
          onSearch={setSearch}
          searchPlaceholder="Search delivery, process, processor or RE No…"
          searchWide
        />
      }
    >
      {/* An analysis row carries no created_at, so withCreatedColumns leaves the columns as they are. */}
      <DataTable
        columns={withCreatedColumns(columns, shown)}
        rows={shown}
        getKey={(r) => r.id}
        empty={rows.length ? "No delivery matches." : "No processing delivery has gone out yet."}
      />
    </ListBand>
  );
}
