import Link from "next/link";
import { Plus } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { PageHeader } from "@/components/ui/page-header";
import { fmtDate, fmtNumber } from "@/lib/format";
import type { KnitReceiptListRow } from "@/lib/production/knitting-service";
import { KnitReceiptRowActions } from "./knit-receipt-row-actions";

const BASE = "/process/knitting-hub";

/**
 * The register of Fabric Receipts, or of Yarn Returns (client 2026-11-11, 0831: "distinct
 * screens/menus"). Server-rendered; a posted document is deleted, which reverses its posting
 * (0839), or — a Fabric Receipt only — edited in one reversal + re-post (0884). "+ New" opens the entry
 * screen (pick the Knitting Order, post) — since 2026-11-12 these are no longer tabs of the order.
 */
export function KnittingReceiptsRegister({
  kind,
  rows,
  canCreate,
  canDelete = false,
}: {
  kind: "fabric" | "yarn_return";
  rows: KnitReceiptListRow[];
  canCreate: boolean;
  canDelete?: boolean;
}) {
  const fabric = kind === "fabric";
  const columns: Column<KnitReceiptListRow>[] = [
    {
      header: fabric ? "Receipt No" : "Return No",
      // Opens the document (user 2026-11-12: "need to show the exact screen for the receipt and return").
      cell: (r) => (
        <Link href={`${fabric ? "/process/knitting-receipts" : "/process/knitting-returns"}/${r.id}`} className="font-mono text-xs font-medium text-primary hover:underline">
          {r.code ?? "—"}
        </Link>
      ),
    },
    { header: "Date", cell: (r) => <span className="tabular-nums text-sm">{fmtDate(r.receipt_date)}</span> },
    {
      header: "KO No",
      cell: (r) => (
        <Link href={`${BASE}/${r.order_id}`} className="font-mono text-xs text-primary hover:underline">
          {r.order_code ?? "—"}
        </Link>
      ),
    },
    { header: "RE No", cell: (r) => <span className="text-sm">{r.re_no ?? "—"}</span> },
    { header: "Knitter", cell: (r) => <span className="text-sm">{r.knitter ?? "—"}</span> },
    { header: "Knitter DC", cell: (r) => <span className="text-sm">{r.vendor_dc_no ?? "—"}</span> },
    ...(fabric ? [{ header: "Rolls", align: "right" as const, cell: (r: KnitReceiptListRow) => <span className="tabular-nums text-sm">{r.rolls || "—"}</span> }] : []),
    { header: fabric ? "Fabric Kg" : "Yarn Back Kg", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.kg)}</span> },
    // Delete (0839, user 2026-11-13) — reverses the posting; the one client island on this page.
    {
      header: "",
      align: "right",
      // Edit (0884, D2) — Fabric Receipts only; a Yarn Return is deleted and posted again.
      cell: (r) => <KnitReceiptRowActions id={r.id} code={r.code} orderStatus={r.order_status} canDelete={canDelete} canEdit={fabric && canCreate} />,
    },
  ];
  return (
    <div className="space-y-4">
      <PageHeader
        title={fabric ? "Fabric Receipts" : "Yarn Returns"}
        description={
          fabric
            ? "Knitted fabric received from the knitters"
            : "Unknitted yarn the knitters sent back"
        }
        actions={
          canCreate ? (
            <Link href={fabric ? "/process/knitting-receipts/new" : "/process/knitting-returns/new"} className={buttonClasses({ size: "md" })}>
              <Plus className="h-4 w-4" aria-hidden />
              {fabric ? "New Fabric Receipt" : "New Yarn Return"}
            </Link>
          ) : null
        }
      />
      <DataTable
        columns={withCreatedColumns(columns, rows)}
        rows={rows}
        getKey={(r) => r.id}
        empty={
          fabric
            ? "No fabric received yet — fabric comes back once yarn has gone to a knitter. Use New Fabric Receipt then."
            : "No yarn returned yet — a return is posted once a knitter sends unknitted yarn back."
        }
      />
    </div>
  );
}
