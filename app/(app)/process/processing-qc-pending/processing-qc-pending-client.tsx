"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, CircleX } from "lucide-react";
import { DataTable, type Column } from "@/components/ui/data-table";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { RowIconAction } from "@/components/ui/row-actions";
import { Sheet } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Field } from "@/components/ui/field";
import { Truncated } from "@/components/ui/truncated";
import { DocRefHeader } from "@/components/ui/doc-ref-header";
import { useToast } from "@/components/ui/toast";
import { KnitBinRows } from "@/components/process/knit-bin-split";
import { ProcessingQcFailedSheet } from "@/components/process/processing-qc-failed";
import { failProcessingQc, passProcessingQc } from "@/lib/process/processing-receipt-actions";
import { knitBinRowsFrom, knitBinsProblem, knitBinValues, reshapeKnitBins, type KnitBinRow } from "@/lib/production/knit-bin-split";
import type { ProcessingPendingQcLine } from "@/lib/process/processing-types";
import type { GrnBinOption, GrnStoreOption } from "@/lib/purchase/grn-service";
import { fmtDate, fmtNumber } from "@/lib/format";
import { useUnsavedGuard } from "@/lib/reload-guard";

type Open = { kind: "pass" | "fail"; line: ProcessingPendingQcLine; seq: number } | null;

const describe = (r: ProcessingPendingQcLine) => `${r.item_name}${r.lot_no ? ` · Lot ${r.lot_no}` : ""}`;

/**
 * Processing ▸ Pending QC — the list and its two decisions. The knitting twin
 * (app/(app)/process/knitting-qc-pending/knit-qc-pending-client.tsx) with kg only: a processing
 * receipt counts no rolls, so the bin split asks Bin · Kg.
 */
export function ProcessingQcPendingClient({
  lines,
  stores,
  bins,
  defaultStoreId,
  canDecide,
  canCreateBin = false,
}: {
  lines: ProcessingPendingQcLine[];
  stores: GrnStoreOption[];
  bins: GrnBinOption[];
  defaultStoreId: string | null;
  canDecide: boolean;
  canCreateBin?: boolean;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [open, setOpen] = useState<Open>(null);
  const [seq, setSeq] = useState(0);
  const [isPending, startTransition] = useTransition();
  // A reload mid-Fail would lose whether the DC was raised.
  useUnsavedGuard(isPending);
  const noRight = canDecide ? null : "You do not have permission to decide QC";
  const show = (kind: "pass" | "fail", line: ProcessingPendingQcLine) => {
    setSeq((n) => n + 1);
    setOpen({ kind, line, seq: seq + 1 });
  };

  const columns: Column<ProcessingPendingQcLine>[] = [
    { header: "GRN No", cell: (r) => <span className="font-mono text-xs font-medium">{r.receipt_code ?? "—"}</span> },
    { header: "GRN Date", cell: (r) => <span className="text-sm">{fmtDate(r.receipt_date)}</span> },
    { header: "Delivery", cell: (r) => <span className="font-mono text-xs">{r.order_code ?? "—"}</span> },
    { header: "RE No", cell: (r) => <span className="font-mono text-xs">{r.re_no ?? "—"}</span> },
    { header: "Processor", cell: (r) => <Truncated>{r.vendor_name ?? "—"}</Truncated> },
    { header: "Process", cell: (r) => <span className="text-sm">{r.process_name ?? "—"}</span> },
    { header: "Fabric", cell: (r) => <Truncated>{r.item_name}</Truncated> },
    { header: "Lot", cell: (r) => <span className="text-sm">{r.lot_no ?? "—"}</span> },
    { header: "Kg", align: "right", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.received_kg)}</span> },
    {
      header: "",
      align: "right",
      cell: (r) => (
        <div className="flex items-center justify-end gap-1">
          <RowIconAction label="Pass" name={describe(r)} icon={CircleCheck} disabledReason={noRight} onClick={() => show("pass", r)} />
          <RowIconAction label="Fail" name={describe(r)} icon={CircleX} danger disabledReason={noRight} onClick={() => show("fail", r)} />
        </div>
      ),
    },
  ];

  return (
    <>
      <DataTable
        columns={withCreatedColumns(columns, lines)}
        rows={lines}
        getKey={(r) => r.id}
        empty="Nothing is waiting for QC — every processed fabric line has been inspected."
      />
      {open?.kind === "pass" ? (
        <PassSheet
          key={open.seq}
          line={open.line}
          stores={stores}
          bins={bins}
          defaultStoreId={open.line.store_id ?? defaultStoreId}
          canCreateBin={canCreateBin}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === "fail" ? (
        <ProcessingQcFailedSheet
          key={open.seq}
          description={describe(open.line)}
          kg={open.line.received_kg}
          busy={isPending}
          onClose={() => setOpen(null)}
          onConfirm={(c) =>
            startTransition(async () => {
              const res = await failProcessingQc(open.line.id, c);
              if (res.ok) {
                success(`QC failed — ${fmtNumber(open.line.received_kg)} kg to the ${c.action === "rejection" ? "Rejection" : "Replacement"} DC`);
                setOpen(null);
                router.refresh();
              } else {
                toastError(res.error);
              }
            })
          }
        />
      ) : null}
    </>
  );
}

/** PASS ONE LINE: the whole line into stock, in one bin or split across several that hold its kg exactly. */
function PassSheet({
  line,
  stores,
  bins,
  defaultStoreId,
  canCreateBin,
  onClose,
}: {
  line: ProcessingPendingQcLine;
  stores: GrnStoreOption[];
  bins: GrnBinOption[];
  defaultStoreId: string | null;
  canCreateBin: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, startTransition] = useTransition();
  const [storeId, setStoreId] = useState(defaultStoreId ?? stores[0]?.id ?? "");
  const [rows, setRows] = useState<KnitBinRow[]>(() => reshapeKnitBins(knitBinRowsFrom(null), line.received_kg, null));
  const [added, setAdded] = useState<GrnBinOption[]>([]);
  const [dirty, setDirty] = useState(false);
  useUnsavedGuard(dirty || isPending);

  const problem = !storeId ? "Pick the store" : knitBinsProblem(rows, line.received_kg, null);
  const canSave = !isPending && !problem;

  function save() {
    if (!canSave) return;
    const picked = knitBinValues(rows).map((b) => ({ bin_id: b.bin_id, rolls: null, net_kg: b.net_kg }));
    startTransition(async () => {
      const res = await passProcessingQc(line.id, { store_id: storeId, bins: picked });
      if (res.ok) {
        setDirty(false);
        success(`QC passed — ${fmtNumber(line.received_kg)} kg into ${picked.length > 1 ? `${picked.length} bins` : "stock"}`);
        onClose();
        router.refresh();
      } else {
        toastError(res.error);
      }
    });
  }

  return (
    <Sheet
      open
      onClose={onClose}
      size="sm"
      alignToPane
      title={`QC · ${line.receipt_code ?? "Fabric Receipt"}`}
      footer={
        <div data-focus-region="footer" className="flex items-center justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={isPending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!canSave}>
            {isPending ? "Saving…" : "Pass"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="text-sm">
          <DocRefHeader className="mb-0.5" refs={[line.order_code, line.re_no]} />
          <div className="font-medium">{describe(line)}</div>
          <div className="text-xs text-muted-foreground">
            {line.vendor_name ?? "—"}
            {line.process_name ? ` · ${line.process_name}` : ""} · <span className="tabular-nums">{fmtNumber(line.received_kg)}</span> kg
          </div>
        </div>
        <Field label="Store" required htmlFor="proc-qc-store">
          <Select
            id="proc-qc-store"
            value={storeId}
            onChange={(e) => {
              setDirty(true);
              setStoreId(e.target.value);
              // The bins follow the store (0800) — a new store starts the split again.
              setRows(reshapeKnitBins(knitBinRowsFrom(null), line.received_kg, null));
            }}
          >
            {stores.length === 0 ? <option value="">No store in this unit</option> : null}
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <KnitBinRows
          description={describe(line)}
          storeId={storeId}
          bins={[...bins, ...added]}
          rows={rows}
          onRows={(next) => {
            setDirty(true);
            setRows(next);
          }}
          kg={line.received_kg}
          rolls={null}
          canCreateBin={canCreateBin}
          onBinCreated={(nb) => setAdded((xs) => [...xs, { id: nb.id, code: nb.code, description: null, store_id: nb.store_id }])}
        />
      </div>
    </Sheet>
  );
}
