import Link from "next/link";
import { FileText } from "lucide-react";
import { notFound } from "next/navigation";
import { requirePermission, can } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { BackLink } from "@/components/ui/back-link";
import { buttonClasses } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { statusTone } from "@/lib/ui/status-tone";
import { fmtDate, fmtMoney, fmtNumber } from "@/lib/format";
import { PROC_STATUS_LABELS, type ProcStatus } from "@/lib/stores/process-types";
import { getProcessingSheet, type ProcessingSheet } from "@/lib/process/processing-service";
import { ProcessOrderActions } from "@/app/(app)/stores/process-orders/[orderId]/process-order-actions";

// The process-order screens' own override, kept identical (AGENTS.md "Status colours").
const PROC_STATUS_TONE_OVERRIDES = { in_process: "warning" } as const;
type Line = ProcessingSheet["lines"][number];
type Dc = ProcessingSheet["dcs"][number];
type Rc = ProcessingSheet["receipts"][number];

/**
 * PROCESS ▸ PROCESSING ▸ PROCESSING DELIVERY ▸ one delivery (user 2026-11-17, "continue to build next step").
 * A delivery used to open on the old Stores process-order page, outside the module and in another
 * layout. Here: the facts, the MD's answer on its rates, the actions (Delivery Now · Close delivery… ·
 * Cancel — the same component and server actions the old page uses), its lines with what was sent,
 * received and is still at the processor, its DCs (each with its print) and its receipts (Receive for a
 * DC still out). The tables are the DOCUMENT's lines — never paged (AGENTS.md "Pagination").
 */
export default async function ProcessingDeliveryPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("stores", "view");
  const { id } = await params;
  const [sheet, canEdit] = await Promise.all([getProcessingSheet(id), can("stores", "edit")]);
  if (!sheet) notFound();
  const t = sheet.totals;
  const dcIds = [...new Map(sheet.dcs.map((d) => [d.id, d])).values()];
  const reNos = [...new Set(sheet.lines.map((l) => l.re_no).filter((x): x is string => !!x))];
  const statusWord =
    sheet.status === "draft" && sheet.rate_approval === "pending" ? "Pending Rate Approval" : (PROC_STATUS_LABELS[sheet.status as ProcStatus] ?? sheet.status);

  const facts: { label: string; value: string }[] = [
    { label: sheet.chain.length ? "Process Chain" : "Process", value: sheet.chain.length ? sheet.chain.map((c) => c.name).join(" → ") : (sheet.process_name ?? "—") },
    { label: "Processor", value: sheet.vendor_name ?? "—" },
    { label: "RE No", value: reNos.join(", ") || "—" },
    { label: "Date", value: sheet.order_date ? fmtDate(sheet.order_date) : "—" },
    { label: "Expected Return", value: sheet.expected_date ? fmtDate(sheet.expected_date) : "—" },
    { label: "GST", value: `${fmtNumber(sheet.gst_pct)}%` },
    { label: "Allowed Loss", value: sheet.allowed_pct == null ? "—" : `${fmtNumber(sheet.allowed_pct)}%` },
    { label: "Unit", value: sheet.unit ?? "—" },
  ];

  const lineColumns: Column<Line>[] = [
    {
      header: "Fabric",
      cell: (l) => (
        <span className="block min-w-[14rem] max-w-[22rem] whitespace-normal text-sm">
          <span className="font-medium">{l.description}</span>
          {l.re_no ? <span className="block font-mono text-xs text-muted-foreground">{l.re_no}</span> : null}
        </span>
      ),
    },
    {
      header: "Colour · Shade",
      cell: (l) => (
        <span className="text-sm">
          {l.colour ?? "—"}
          {l.shade ? <span className="block text-xs text-muted-foreground">{l.shade}</span> : null}
        </span>
      ),
    },
    { header: "Target", cell: (l) => <span className="text-sm">{l.target ?? "—"}</span> },
    { header: "Program kg", align: "right", cell: (l) => <span className="tabular-nums text-sm">{l.program_kg == null ? "—" : fmtNumber(l.program_kg)}</span> },
    { header: "Rate ₹/kg", align: "right", cell: (l) => <span className="tabular-nums text-sm">{fmtMoney(l.rate)}</span> },
    { header: "Sent kg", align: "right", cell: (l) => <span className="tabular-nums text-sm">{fmtNumber(l.sent_kg)}</span> },
    { header: "Received kg", align: "right", cell: (l) => <span className="tabular-nums text-sm">{fmtNumber(l.received_kg)}</span> },
    {
      header: "At Processor kg",
      align: "right",
      cell: (l) => <span className={`tabular-nums text-sm ${l.at_vendor_kg > 0.0005 ? "font-semibold text-warning" : "text-muted-foreground"}`}>{fmtNumber(l.at_vendor_kg)}</span>,
    },
  ];
  const dcColumns: Column<Dc>[] = [
    {
      header: "DC No",
      cell: (d) => (
        <Link href={`/stores/process-dc/${d.id}/print`} className="font-mono text-sm text-primary hover:underline">
          {d.code ?? "—"}
        </Link>
      ),
    },
    { header: "Date", cell: (d) => <span className="text-sm">{d.dc_date ? fmtDate(d.dc_date) : "—"}</span> },
    { header: "Line", cell: (d) => <span className="text-sm">{d.line}</span> },
    { header: "From · Lot", cell: (d) => <span className="text-sm">{[d.store, d.lot].filter(Boolean).join(" · ") || "—"}</span> },
    { header: "Kg", align: "right", cell: (d) => <span className="tabular-nums text-sm">{fmtNumber(d.kg)}</span> },
    {
      header: "",
      align: "right",
      cell: (d) =>
        canEdit && (d.status === "issued" || d.status === "partially_returned") ? (
          <Link href={`/process/processing-receipts/receive/${d.id}`} className={buttonClasses({ size: "sm", variant: "outline" })}>
            Receive
          </Link>
        ) : (
          <StatusPill tone={statusTone(d.status)}>{d.status === "closed" ? "Closed" : d.status === "partially_returned" ? "Partly received" : d.status}</StatusPill>
        ),
    },
  ];
  const rcColumns: Column<Rc>[] = [
    { header: "GRN No", cell: (r) => <span className="font-mono text-sm">{r.code ?? "—"}</span> },
    { header: "Date", cell: (r) => <span className="text-sm">{r.receipt_date ? fmtDate(r.receipt_date) : "—"}</span> },
    { header: "Line", cell: (r) => <span className="text-sm">{r.line}</span> },
    { header: "Into · Lot", cell: (r) => <span className="text-sm">{[r.store, r.lot].filter(Boolean).join(" · ") || "—"}</span> },
    { header: "Used kg", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.used_kg)}</span> },
    { header: "Received kg", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.received_kg)}</span> },
    {
      header: "Loss",
      align: "right",
      cell: (r) => (
        <span className="tabular-nums text-sm">
          {fmtNumber(r.loss_kg)}
          {r.loss_pct != null ? <span className="text-xs text-muted-foreground"> ({fmtNumber(r.loss_pct)}%)</span> : null}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title={sheet.code ?? "Processing Delivery"}
        description={sheet.chain.length ? `${sheet.chain.map((c) => c.name).join(" → ")} · ${sheet.vendor_name ?? ""}` : `${sheet.process_name ?? ""} · ${sheet.vendor_name ?? ""}`}
        actions={
          <span className="flex items-center gap-3">
            <StatusPill tone={sheet.rate_approval === "pending" && sheet.status === "draft" ? "warning" : statusTone(sheet.status, PROC_STATUS_TONE_OVERRIDES)}>{statusWord}</StatusPill>
            {/* A DRAFT IS CHANGED IN PLACE (0869) — not while the MD decides, never once a DC is raised. */}
            {canEdit && sheet.status === "draft" && sheet.rate_approval !== "pending" && dcIds.length === 0 ? (
              <Link href={`/process/processing-delivery/${sheet.id}/edit`} className={buttonClasses({ size: "md", variant: "outline" })}>
                Edit draft
              </Link>
            ) : null}
            <Link href={`/process/processing-analysis/${sheet.id}`} className={buttonClasses({ size: "md", variant: "outline" })}>
              <FileText className="h-4 w-4" aria-hidden />
              Report
            </Link>
            <BackLink target={{ href: "/process/processing-delivery", label: "Processing Delivery" }} />
          </span>
        }
      />

      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl border border-[#dde4eb] bg-white px-4 py-3 sm:grid-cols-4">
        {facts.map((f) => (
          <div key={f.label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{f.label}</dt>
            <dd className="text-sm font-medium">{f.value}</dd>
          </div>
        ))}
      </dl>

      {/* THE ACTIONS — Delivery Now · Close delivery… · Cancel, and the MD's answer on its rates. */}
      {/* The box shows only when the actions render something — a closed or cancelled delivery, or a
          viewer without edit, used to get an empty bordered strip here. */}
      <div className="hidden rounded-xl border border-[#dde4eb] bg-white px-4 py-3 has-[button]:block has-[p]:block">
        <ProcessOrderActions
          orderId={sheet.id}
          status={sheet.status}
          canEdit={canEdit}
          rateApproval={sheet.rate_approval}
          rateNote={sheet.rate_approval_note}
          processing
          hasSentDc={dcIds.length > 0}
          atProcessorKg={t.at_vendor}
        />
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">
          Lines <span className="font-normal text-muted-foreground">· sent {fmtNumber(t.sent)} kg · received {fmtNumber(t.received)} kg · at the processor {fmtNumber(t.at_vendor)} kg</span>
        </h2>
        <DataTable columns={lineColumns} rows={sheet.lines} getKey={(l) => l.id} paginate={false} empty="No lines." />
      </section>

      {/* A DRAFT HAS SENT NOTHING (user 2026-11-24): two empty tables under it were half the page saying
          "nothing yet". Each section appears once it has a row. */}
      {sheet.dcs.length ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Delivery challans</h2>
          <DataTable columns={dcColumns} rows={sheet.dcs} getKey={(d) => `${d.id}-${d.line}-${d.lot ?? ""}`} paginate={false} />
        </section>
      ) : (
        <p className="text-sm text-muted-foreground">
          {sheet.status === "draft" ? "No DC has gone out yet — Delivery Now sends the fabric and prints the DC." : "No DC went out on this delivery."}
        </p>
      )}

      {sheet.receipts.length ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Fabric receipts (GRN)</h2>
          <DataTable columns={rcColumns} rows={sheet.receipts} getKey={(r) => `${r.id}-${r.line}`} paginate={false} />
        </section>
      ) : null}
    </div>
  );
}
