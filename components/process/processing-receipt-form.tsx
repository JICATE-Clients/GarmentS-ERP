"use client";

import { useState, useTransition, type FocusEvent } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ChildGrid, type ChildGridColumn } from "@/components/masters/child-grid";
import { Button } from "@/components/ui/button";
import { DENSE, DOC_BOTTOM_BAR, DOC_CHIP, DOC_FRAME, DOC_RULE, DocDateChip, DocHint, DocTotals, GRID_HEAD, type HintKind } from "@/components/purchase/doc-surface";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Field, FieldError, FieldRow, FIELD_WIDTH_CSS } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusPill } from "@/components/ui/status-pill";
import { Truncated } from "@/components/ui/truncated";
import type { SheetOrigin } from "@/components/ui/sheet";
import { StoreBinPickCell } from "@/components/purchase/store-bin-editor";
import { KnitBinSplitSheet, knitBinSummary } from "@/components/process/knit-bin-split";
import { ProcessingQcFailedSheet, type ProcessingQcAction } from "@/components/process/processing-qc-failed";
import { useToast } from "@/components/ui/toast";
import { receiveProcessingDc } from "@/lib/process/processing-receipt-actions";
import { chainReceived, computeStages, stagePayload, stagesProblem, stageSummary, type StageCalc, type StageStep } from "@/lib/process/processing-receipt-stages";
import { compoundedLoss, type ProcessingQcStatus, type ReceiptBin } from "@/lib/process/processing-types";
import { knitBinRowsFrom, knitBinsProblem } from "@/lib/production/knit-bin-split";
import type { ProcessDc } from "@/lib/stores/process-dc-service";
import type { BinOption, StoreOption } from "@/lib/stores/production-dc-service";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { useAccordion } from "@/lib/ui/use-accordion";
import { today } from "@/lib/calendar";
import { fmtNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * PROCESS ▸ PROCESSING ▸ FABRIC RECEIPT (GRN) — processed fabric back from one processing DC
 * (doc/process/processing-multi-stage-plan.md, user 2026-11-20). Started from the general Job Work
 * form (`app/(app)/stores/process-dc/_components/process-receipt-form.tsx`, 0787), which Stores ▸
 * Process DC keeps unchanged; Processing adds three things it does not have:
 *
 *   D2  STAGE LOSS — a Multiple Process DC's line folds open one row per chain step: Vendor Received
 *       (step 1 = the line's Used, step k+1 = step k Delivered — derived, read-only), Vendor Delivered
 *       (typed), Stage Loss kg · %, and OK / OVER against THAT step's allowed loss. The last step's
 *       Delivered IS the line's Received — one value, so the line's Received box is read-only there.
 *   D4  QC PER LINE — Passed / Pending / Failed, the knitting receipt's rule (0882): Pending holds the
 *       fabric off stock, off the bin and off the bill until Processing ▸ Pending QC decides it; Failed
 *       asks Rejection / Replacement and a reason and puts nothing away.
 *   D4  BIN SPLIT — a Passed line goes into one bin or is split across several that hold its kg
 *       exactly (`KnitBinSplitSheet`, rolls not asked: a processing receipt counts kg only).
 *
 * Loss over the allowed is a WARNING, never a block (0787's rule, unchanged).
 */

type Line = {
  key: string;
  item: string;
  uom: string | null;
  left: number;
  outputId: string;
  received: string;
  used: string;
  close: boolean;
  storeId: string;
  binId: string;
  lotNo: string;
  /** Chain DCs: what each step delivered, by step order ("" = not typed). */
  delivered: string[];
  qc: ProcessingQcStatus;
  qcAction: ProcessingQcAction | null;
  qcReason: string;
  /** More than one = a bin split; a single bin lives on `binId`. */
  bins: ReceiptBin[];
  /** 0930 FLAT KNIT: pieces + kg per size (keyed by size id, "_" = unsized); `pieces` when the DC sent no sizes. */
  sizes: Record<string, { pcs: string; kg: string }>;
  pieces: string;
};

/** A flat-knit DC line's size rows, as the delivery sent them (0926). */
type FlatSent = { size_id: string | null; size_name: string; pieces: number }[];

type StepRow = StageCalc & { key: string; lineKey: string; index: number; item: string };

function num(s: string): number {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
}
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function ProcessingReceiptForm({
  dc,
  items,
  stores,
  bins,
  steps,
  lineSteps,
  flat,
  home = "/process/processing-receipts",
}: {
  dc: ProcessDc;
  items: { id: string; code: string | null; name: string }[];
  stores: StoreOption[];
  bins: BinOption[];
  /** A Multiple Process DC's chain steps, in order; empty for a single-process DC (no step grid). */
  steps: StageStep[];
  /** 0927: each DC line's OWN steps (its fabric line's route), keyed by DC line id; absent = `steps`. */
  lineSteps?: Record<string, StageStep[]>;
  /** 0930: the FLAT-KNIT DC lines (keyed by DC line id) and the sizes their delivery sent — they come back
   *  in pieces AND kg, size by size. A line absent here is circular: kg (and rolls) as before. */
  flat?: Record<string, FlatSent>;
  /** Where Cancel and a posted receipt go back to. */
  home?: string;
}) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, startTransition] = useTransition();
  const chain = steps.length > 0;
  const orderedSteps = [...steps].sort((a, b) => a.sno - b.sno);
  const stepsFor = (key: string) => (lineSteps?.[key] ? [...lineSteps[key]].sort((a, b) => a.sno - b.sno) : orderedSteps);
  // A receipt never lands in the Processing store (it is the fabric AT the processor) nor a Rejection store.
  const intoStores = stores.filter((s) => s.store_type !== "processing" && s.store_type !== "rejection");
  const defaultStore = intoStores.find((s) => s.store_type === "material")?.id ?? intoStores[0]?.id ?? "";
  const [receiptDate, setReceiptDate] = useState(() => today());
  const [vendorDc, setVendorDc] = useState("");
  const [lines, setLines] = useState<Line[]>(() =>
    dc.lines
      .map((l) => ({
        key: l.id,
        item: l.item_name,
        uom: l.uom,
        left: r3(l.sent_qty - l.returned_qty),
        outputId: l.output_item_id ?? l.item_id,
        received: "",
        used: String(r3(l.sent_qty - l.returned_qty)),
        close: false,
        storeId: defaultStore,
        binId: "",
        lotNo: "",
        delivered: stepsFor(l.id).map(() => ""),
        qc: "passed" as ProcessingQcStatus,
        qcAction: null,
        qcReason: "",
        bins: [],
        sizes: {},
        pieces: "",
      }))
      .filter((l) => l.left > 0),
  );
  const [dirty, setDirty] = useState(false);
  /** The line whose QC is being failed, and the line being split across bins — one sub-sheet at a time. */
  const [failFor, setFailFor] = useState<{ key: string; seq: number } | null>(null);
  const [splitFor, setSplitFor] = useState<{ key: string; seq: number; origin: SheetOrigin; value: ReceiptBin[] } | null>(null);
  const [seq, setSeq] = useState(0);
  // Folds are accordions (AGENTS.md): one line's steps open at a time; working in a line opens it.
  const fold = useAccordion(lines[0]?.key ?? null);
  useUnsavedGuard(dirty || isPending);

  const itemOptions: ComboboxOption[] = items.map((i) => ({ value: i.id, label: i.name, search: i.code ?? undefined }));
  function update(key: string, patch: Partial<Omit<Line, "key">>) {
    setDirty(true);
    setLines((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        // A split holds THIS store and THIS kg — change either and it starts again.
        const reset = ("storeId" in patch || "received" in patch || "sizes" in patch || "delivered" in patch || "used" in patch || "close" in patch) && !("bins" in patch) ? { bins: [] } : {};
        return { ...l, ...reset, ...patch };
      }),
    );
  }

  const usedOf = (l: Line) => (l.close ? l.left : num(l.used));
  const stagesOf = (l: Line): StageCalc[] =>
    computeStages(
      stepsFor(l.key),
      usedOf(l),
      l.delivered.map((d) => (d.trim() === "" ? null : num(d))),
    );
  /* FLAT KNIT (0930): the line's size rows — the delivery's sizes, or one unsized row when it sent none. */
  const flatOf = (l: Line): FlatSent | null => (flat && l.key in flat ? (flat[l.key].length ? flat[l.key] : []) : null);
  const sizeKey = (z: { size_id: string | null }) => z.size_id ?? "_";
  const sizesKg = (l: Line) => r3(Object.values(l.sizes).reduce((t, z) => t + num(z.kg), 0));
  const flatPieces = (l: Line) => {
    const f = flatOf(l);
    if (!f) return 0;
    return f.length ? Object.values(l.sizes).reduce((t, z) => t + Math.round(num(z.pcs)), 0) : Math.round(num(l.pieces));
  };
  const receivedOf = (l: Line) => (chain ? chainReceived(stagesOf(l)) : flatOf(l)?.length ? sizesKg(l) : num(l.received));
  const lossOf = (l: Line) => r3(usedOf(l) - receivedOf(l));
  const pctOf = (l: Line) => (usedOf(l) > 0 ? Math.round((lossOf(l) / usedOf(l)) * 10000) / 100 : 0);
  const allowed = chain ? compoundedLoss(orderedSteps.map((s) => s.loss_pct_allowed)) : dc.allowed_loss_pct;
  const active = (l: Line) => receivedOf(l) > 0 || l.close;
  const splitProblem = (l: Line) => (l.bins.length > 1 ? knitBinsProblem(knitBinRowsFrom(l.bins), receivedOf(l), null) : null);
  const problemOf = (l: Line): string | null => {
    if (chain) {
      const sp = stagesProblem(stagesOf(l));
      if (sp) return sp;
    }
    if (!active(l)) return null;
    if (usedOf(l) <= 0) return "Say how much it used";
    if (usedOf(l) > l.left + 1e-9) return `Only ${fmtNumber(l.left)} is at the vendor`;
    if (lossOf(l) < -1e-9) return "More back than was used";
    if (receivedOf(l) > 0) {
      const f = flatOf(l);
      if (f) {
        if (flatPieces(l) <= 0) return "Flat knit comes back in pieces too — enter the pieces";
        if (f.length && Object.values(l.sizes).some((z) => (num(z.kg) > 0) !== (num(z.pcs) > 0))) return "Each size needs both pieces and kg";
        if (f.length && chain && Math.abs(sizesKg(l) - receivedOf(l)) > 0.001) return `The sizes add up to ${fmtNumber(sizesKg(l))} kg, not the ${fmtNumber(receivedOf(l))} kg received`;
      }
      if (l.qc === "passed" && !l.storeId) return "Pick a store";
      if (l.qc === "passed") {
        const bp = splitProblem(l);
        if (bp) return bp;
      }
      if (l.qc === "failed" && (!l.qcAction || !l.qcReason.trim())) return "Say Rejection or Replacement, and why";
    }
    return null;
  };
  const sending = lines.filter(active);
  const blocked = lines.some((l) => !!problemOf(l));
  const canSave = !isPending && !!receiptDate && sending.length > 0 && !blocked;
  const pendingCount = sending.filter((l) => receivedOf(l) > 0 && l.qc === "pending").length;
  const failedCount = sending.filter((l) => receivedOf(l) > 0 && l.qc === "failed").length;
  const keptKg = r3(sending.reduce((t, l) => (l.qc === "passed" ? t + receivedOf(l) : t), 0));

  function post() {
    if (!canSave) return;
    startTransition(async () => {
      const result = await receiveProcessingDc(dc.id, {
        receipt_date: receiptDate,
        vendor_dc_no: vendorDc.trim() || null,
        lines: sending.map((l) => {
          const rec = receivedOf(l);
          // Nothing came back (Close only): no QC to decide, nothing to put away.
          const qc: ProcessingQcStatus = rec > 0 ? l.qc : "passed";
          const split = qc === "passed" && l.bins.length > 1;
          const st = stagesOf(l);
          return {
            dc_line_id: l.key,
            output_item_id: l.outputId || null,
            received_qty: rec,
            input_used_qty: usedOf(l),
            close_balance: l.close,
            // Passed: where it goes. Pending: remembered for the QC pass (0922). Failed: the Rejection store.
            store_id: qc !== "failed" && rec > 0 ? l.storeId || null : null,
            bin_id: qc === "passed" && !split ? l.binId || null : null,
            lot_no: l.lotNo.trim() || null,
            // 0922: a chain line that brought fabric back carries all its steps; a Close-only line (nothing back) none.
            stages: chain && rec > 0 ? stagePayload(st) : [],
            qc_status: qc,
            qc_action: qc === "failed" ? l.qcAction : null,
            qc_reason: qc === "failed" ? l.qcReason.trim().toUpperCase() : null,
            bins: split ? l.bins : [],
            // 0930: a flat-knit line goes back with its pieces, by size where the DC sent sizes.
            ...(flatOf(l) && rec > 0
              ? flatOf(l)!.length
                ? {
                    sizes: flatOf(l)!
                      .map((z) => ({ size_id: z.size_id, pieces: Math.round(num(l.sizes[sizeKey(z)]?.pcs ?? "")), net_kg: r3(num(l.sizes[sizeKey(z)]?.kg ?? "")) }))
                      .filter((z) => z.pieces > 0 && z.net_kg > 0),
                  }
                : { pieces: flatPieces(l) || null }
              : {}),
          };
        }),
      });
      if (result.ok) {
        setDirty(false);
        const note = [
          pendingCount ? `${pendingCount} line${pendingCount === 1 ? "" : "s"} to Pending QC — not in stock until passed` : null,
          failedCount ? `${failedCount} failed line${failedCount === 1 ? "" : "s"} going back on a DC` : null,
        ]
          .filter(Boolean)
          .join("; ");
        success(`Received — ${fmtNumber(keptKg)} kg into stock and the draft bill updated${note ? ` · ${note}` : ""}`);
        router.push(home);
      } else {
        toastError(result.error);
      }
    });
  }

  const openSplit = (l: Line, origin: SheetOrigin) => {
    const next = seq + 1;
    setSeq(next);
    const seed: ReceiptBin[] = l.bins.length > 1 ? l.bins : l.binId ? [{ bin_id: l.binId, rolls: null, net_kg: receivedOf(l) }] : [];
    setSplitFor({ key: l.key, seq: next, origin, value: seed });
  };

  // ---- cells ---------------------------------------------------------------------------------
  const qcSelect = (l: Line) => (
    <Select
      aria-label={`QC, ${l.item}`}
      value={l.qc}
      title={l.qc === "failed" ? `${l.qcAction === "replacement" ? "Replacement" : "Rejection"} — ${l.qcReason}` : undefined}
      onChange={(e) => {
        const v = e.target.value as ProcessingQcStatus;
        if (v === "failed") {
          const next = seq + 1;
          setSeq(next);
          setFailFor({ key: l.key, seq: next });
          return;
        }
        // Pending holds no bin — it is chosen when QC is decided.
        update(l.key, { qc: v, qcAction: null, qcReason: "", ...(v === "pending" ? { bins: [], binId: "" } : {}) });
      }}
    >
      <option value="passed">Passed</option>
      <option value="pending">Pending</option>
      <option value="failed">Failed</option>
    </Select>
  );

  const storeBinCell = (l: Line) => {
    if (l.qc === "failed")
      return <span className="text-xs text-muted-foreground">{l.qcAction === "replacement" ? "Replacement DC" : "Rejection DC"}</span>;
    if (l.qc === "pending")
      return (
        <span className="text-xs font-semibold text-warning" title="Held on Processing ▸ Pending QC — not in stock, not billed. The store and bin are chosen when QC passes it.">
          Quarantine
        </span>
      );
    if (l.bins.length > 1) {
      const text = `${intoStores.find((s) => s.id === l.storeId)?.name ?? "Store"} · ${knitBinSummary(l.bins, bins)}`;
      return (
        // button-shape: exempt -- a grid cell's one-line trigger reopening the bin split, styled as the field
        <button
          type="button"
          data-field-trigger
          data-enter-opens
          aria-haspopup="dialog"
          aria-label={`Bins, ${l.item}: ${text}`}
          onClick={(e) => openSplit(l, e.currentTarget.getBoundingClientRect())}
          className="flex h-8 w-full min-w-0 items-center px-2 text-left text-xs text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Truncated text={text} className="min-w-0" />
        </button>
      );
    }
    const needs = !l.storeId ? "Choose the store first" : !(receivedOf(l) > 0) ? "Enter what came back first" : null;
    return (
      <span className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 flex-1">
          <StoreBinPickCell
            description={l.item}
            parent="Receipt"
            stores={intoStores}
            storeId={l.storeId}
            onStore={(v) => update(l.key, { storeId: v, binId: "" })}
            bins={bins}
            binId={l.binId}
            onBin={(v) => update(l.key, { binId: v, bins: [] })}
          />
        </span>
        {/* Off the Tab path (Tab lands on fields only) — the mouse route to a split, as on the knitting GRN. */}
        {/* button-shape: exempt -- a grid cell's inline text trigger opening the bin split sheet, not an action button */}
        <button
          type="button"
          tabIndex={-1}
          disabled={!!needs}
          title={needs ? `Split Bin — ${needs}` : `Split ${fmtNumber(receivedOf(l))} kg across bins`}
          aria-label={`Split bin, ${l.item}${needs ? ` — ${needs}` : ""}`}
          onClick={(e) => openSplit(l, e.currentTarget.getBoundingClientRect())}
          className="shrink-0 whitespace-nowrap px-0.5 text-[11px] font-medium text-primary hover:underline disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline"
        >
          + Split
        </button>
      </span>
    );
  };

  /*
   * Sent Item 144 · At Vendor 88 · Output Item 144 · Used 88 · Received 88 · Loss 112 · Close 72 ·
   * QC 88 · Store · Bin 176 · Lot No 88 = 1088, + 40 (`#`; no ✕ — the rows are the DC's own) = 1128
   * <= 1155 -> tableFrom="5xl". QC (D4) took its 88 from Sent / Output Item (176 -> 144 each, both
   * reveal on hover), Close (88 -> 72) and Lot (112 -> 88).
   */
  const receiptColumns: ChildGridColumn<Line>[] = [
    { header: "Sent Item", width: FIELD_WIDTH_CSS.code, cell: (l) => <Truncated className="text-sm">{l.item}</Truncated> },
    {
      header: "At Vendor",
      width: FIELD_WIDTH_CSS.hug,
      align: "right",
      cell: (l) => (
        <span className="tabular-nums text-sm">
          {fmtNumber(l.left)} <span className="text-xs text-muted-foreground">{l.uom ?? ""}</span>
        </span>
      ),
    },
    {
      header: "Output Item",
      // pick-once: exempt -- the same material repeats across colour / size / component lines
      width: FIELD_WIDTH_CSS.code,
      cell: (l) => (
        <div data-focus-optional>
          <Combobox aria-label={`Output item, ${l.item}`} options={itemOptions} value={l.outputId} openOnFocus={false} onChange={(v) => update(l.key, { outputId: v })} />
        </div>
      ),
    },
    {
      header: "Used",
      width: FIELD_WIDTH_CSS.hug,
      cell: (l) => (
        <Input
          type="number"
          min={0}
          max={l.left}
          inputMode="decimal"
          aria-label={`Input used, ${l.item}`}
          disabled={l.close}
          className="h-8 text-right tabular-nums"
          value={l.close ? String(l.left) : l.used}
          onChange={(e) => update(l.key, { used: e.target.value })}
        />
      ),
    },
    {
      header: "Received",
      width: FIELD_WIDTH_CSS.hug,
      cell: (l) =>
        !chain && flatOf(l)?.length ? (
          // FLAT KNIT (0930): the kg is the sizes' sum — typed on the size rows below.
          <span className="block px-2 text-right tabular-nums text-sm" title="Σ the sizes below">
            {receivedOf(l) > 0 ? fmtNumber(receivedOf(l)) : "—"}
            <span className="block text-[11px] text-muted-foreground">{fmtNumber(flatPieces(l))} pcs</span>
          </span>
        ) : chain ? (
          // The last step's Delivered IS the line's Received (D2) — typed once, in the step grid below.
          <span className="block px-2 text-right tabular-nums text-sm" title="The last step's Vendor Delivered — enter it in the steps below">
            {receivedOf(l) > 0 ? fmtNumber(receivedOf(l)) : "—"}
          </span>
        ) : (
          <Input
            type="number"
            min={0}
            inputMode="decimal"
            aria-label={`Received, ${l.item}`}
            className="h-8 text-right tabular-nums"
            value={l.received}
            onChange={(e) => update(l.key, { received: e.target.value })}
          />
        ),
    },
    {
      header: "Loss",
      width: FIELD_WIDTH_CSS.range,
      cell: (l) => {
        const problem = problemOf(l);
        if (!active(l)) return <FieldError id={`prr-${l.key}-error`}>{problem}</FieldError>;
        const over = allowed != null && allowed > 0 && pctOf(l) > allowed + 1e-9;
        return (
          <div className="leading-tight">
            <div className={"tabular-nums text-sm " + (over ? "font-semibold text-warning" : "")}>
              {fmtNumber(lossOf(l))} · {pctOf(l)}%
            </div>
            {over ? <div className="text-[11px] text-warning">over {fmtNumber(allowed!)}% by {Math.round((pctOf(l) - allowed!) * 100) / 100}%</div> : null}
            <FieldError id={`prr-${l.key}-error`}>{problem}</FieldError>
          </div>
        );
      },
    },
    {
      header: "Close",
      width: FIELD_WIDTH_CSS.num,
      cell: (l) => (
        <label data-focus-optional className="flex items-center gap-1 text-[11px]" title="Nothing more is coming on this line — all still at the vendor counts as used">
          <input type="checkbox" aria-label={`Close the balance, ${l.item}`} checked={l.close} onChange={(e) => update(l.key, { close: e.target.checked })} />
          <span className="text-muted-foreground">bal.</span>
        </label>
      ),
    },
    {
      header: "QC",
      // pick-once: exempt -- every line has its own QC
      width: FIELD_WIDTH_CSS.hug,
      cell: (l) => qcSelect(l),
    },
    {
      // ONE BUTTON, STORE AND BIN IN A POP-UP — GRN's cell (user 2026-11-03), + Split beside it (D4).
      header: "Store · Bin",
      width: FIELD_WIDTH_CSS.term,
      // pick-once: exempt -- several lines may go into the same store and bin
      cell: (l) => storeBinCell(l),
    },
    {
      header: "Lot No",
      width: FIELD_WIDTH_CSS.hug,
      cell: (l) => <Input aria-label={`Lot No, ${l.item}`} className="h-8" value={l.lotNo} onChange={(e) => update(l.key, { lotNo: e.target.value })} />,
    },
  ];

  /*
   * THE STEP GRID (D2). Process Step 176 · Vendor Received 88 · Vendor Delivered 88 · Stage Loss 88 ·
   * Loss % 88 · Status 88 = 616, + 40 = 656 <= 1155 -> tableFrom="5xl".
   */
  const stepColumns: ChildGridColumn<StepRow>[] = [
    {
      header: "Process Step",
      width: FIELD_WIDTH_CSS.term,
      cell: (s) => (
        <span className="text-sm">
          <span className="tabular-nums text-muted-foreground">{s.sno}.</span> {s.process_name}
          <span className="ml-1 text-xs text-muted-foreground">({fmtNumber(s.loss_pct_allowed)}% allowed)</span>
        </span>
      ),
    },
    {
      header: "Vendor Received",
      width: FIELD_WIDTH_CSS.hug,
      align: "right",
      // Derived: step 1 = the line's Used, step k+1 = step k Delivered.
      cell: (s) => <span className="tabular-nums text-sm">{fmtNumber(s.received_kg)}</span>,
    },
    {
      header: "Vendor Delivered",
      width: FIELD_WIDTH_CSS.hug,
      cell: (s) => {
        const line = lines.find((x) => x.key === s.lineKey);
        return (
          <Input
            type="number"
            min={0}
            inputMode="decimal"
            aria-label={`Step ${s.sno} delivered, ${s.item}`}
            className="h-8 text-right tabular-nums"
            value={line?.delivered[s.index] ?? ""}
            onChange={(e) => {
              if (!line) return;
              const next = [...line.delivered];
              next[s.index] = e.target.value;
              update(line.key, { delivered: next });
            }}
          />
        );
      },
    },
    {
      header: "Stage Loss",
      width: FIELD_WIDTH_CSS.hug,
      align: "right",
      cell: (s) => <span className="tabular-nums text-sm">{s.loss_kg == null ? "" : fmtNumber(s.loss_kg)}</span>,
    },
    {
      header: "Loss %",
      width: FIELD_WIDTH_CSS.hug,
      align: "right",
      cell: (s) => <span className={cn("tabular-nums text-sm", s.over && "font-semibold text-warning")}>{s.loss_pct == null ? "" : `${fmtNumber(s.loss_pct)}%`}</span>,
    },
    {
      header: "Status",
      width: FIELD_WIDTH_CSS.hug,
      cell: (s) =>
        s.loss_pct == null ? null : s.over ? (
          <StatusPill tone="warning">Over</StatusPill>
        ) : (
          <StatusPill tone="success">OK</StatusPill>
        ),
    },
  ];

  /** Tabbing along a line in the grid above opens THAT line's steps below (Folds are accordions). */
  function claimFromGrid(e: FocusEvent<HTMLDivElement>) {
    if (!chain) return;
    const row = (e.target as HTMLElement).closest("[data-grid-row]");
    if (!row) return;
    const all = Array.from(e.currentTarget.querySelectorAll("[data-grid-row]"));
    const line = lines[all.indexOf(row)];
    if (line) fold.claim(line.key);
  }

  const blocker = sending.length === 0 ? "Enter Received (or tick Close) on at least one line" : blocked ? "Fix the lines marked in red" : null;
  const hintKind: HintKind = canSave ? "ready" : blocked ? "md" : "todo";
  const failLine = failFor ? lines.find((l) => l.key === failFor.key) : null;
  const splitLine = splitFor ? lines.find((l) => l.key === splitFor.key) : null;

  return (
    <div data-focus-scope>
      <div className={cn("max-w-[88rem]", DOC_FRAME)}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 px-4 py-2.5">
          <h2 className="text-base font-bold">Receive Processed Fabric</h2>
          <span className={DOC_CHIP} title="DC No">
            {dc.code ?? "—"}
          </span>
          <DocDateChip
            id="prr-date"
            label="Receipt Date"
            value={receiptDate}
            onChange={(v) => {
              setDirty(true);
              setReceiptDate(v);
            }}
          />
          <span className={DOC_CHIP} title="Processor · process · Processing Delivery">
            {dc.vendor_name} · {chain ? orderedSteps.map((s) => s.process_name).join(" → ") : (dc.process_type ?? "").toUpperCase()} · {dc.process_order_code ?? "—"}
          </span>
          <span className="ml-auto text-xs text-muted-foreground">
            {allowed != null && allowed > 0
              ? chain
                ? `Allowed loss ${fmtNumber(allowed)}%, compounded over ${orderedSteps.length} steps`
                : `Allowed loss ${allowed}%`
              : "No loss limit set on the order"}
          </span>
        </div>

        <div className={cn(DOC_RULE, "px-4 py-2.5")}>
          <FieldRow>
            <Field label="Vendor DC / Bill No" w="code" htmlFor="prr-vdc">
              <Input
                id="prr-vdc"
                value={vendorDc}
                onChange={(e) => {
                  setDirty(true);
                  setVendorDc(e.target.value);
                }}
              />
            </Field>
          </FieldRow>
        </div>

        <div className={cn(DOC_RULE, "min-w-0 p-2", DENSE)} onFocus={claimFromGrid}>
          {lines.length === 0 ? (
            <p className="grid min-h-40 place-items-center p-6 text-center text-sm text-muted-foreground">Everything on this DC has come back.</p>
          ) : (
            <>
              <p className="px-1 pb-1.5 text-xs text-muted-foreground">
                {chain
                  ? "Enter each step's Vendor Delivered below — the last step's is the line's Received. Blank steps and no Close = nothing back on that line yet"
                  : "Blank Received and no Close = nothing back on that line yet"}
              </p>
              {/* default-row: exempt -- the rows are the DC's own lines, derived; nothing is added here */}
              <ChildGrid<Line>
                columns={receiptColumns}
                rows={lines}
                tableFrom="5xl"
                flatRows
                hideAdd
                hideRemove
                keepOne={false}
                onAdd={() => false}
                onRemove={() => {}}
                frameless
                headerClassName={GRID_HEAD}
              />
            </>
          )}
        </div>

        {/* PIECES BY SIZE (0930, client: flat knit — collars, cuffs, trims — comes back in pieces AND kg, size
            by size, inline, no popup). One small table per flat-knit line: the sizes the delivery sent with
            their pieces, then the pieces and kg received. Circular lines are not listed (kg and rolls only). */}
        {lines.some((l) => flatOf(l)) ? (
          <div className={cn(DOC_RULE, "space-y-2 p-2", DENSE)}>
            <p className="px-1 text-xs font-semibold text-muted-foreground">Pieces by size — flat knit comes back in pieces and kg</p>
            {lines
              .filter((l) => flatOf(l))
              .map((l) => {
                const f = flatOf(l)!;
                return (
                  <section key={l.key} className="overflow-hidden rounded-lg border border-[#dde4eb]">
                    <div className="flex items-center gap-2 bg-muted/40 px-2.5 py-1.5 text-sm">
                      <Truncated className="min-w-0 flex-1 font-medium">{l.item}</Truncated>
                      <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                        {fmtNumber(flatPieces(l))} pcs · {fmtNumber(f.length ? sizesKg(l) : receivedOf(l))} kg
                      </span>
                    </div>
                    {f.length ? (
                      <div className="overflow-x-auto" data-grid-style="sheet" data-grid-cells="flat">
                        <table className="w-full max-w-[34rem] border-collapse text-sm">
                          <thead>
                            <tr>
                              <th className="border border-[var(--table-head-border)] bg-[var(--table-head-bg)] px-2 py-1 text-left text-xs font-semibold text-[var(--table-head-fg)]">Size</th>
                              <th className="border border-[var(--table-head-border)] bg-[var(--table-head-bg)] px-2 py-1 text-right text-xs font-semibold text-[var(--table-head-fg)]">Sent pcs</th>
                              <th className="border border-[var(--table-head-border)] bg-[var(--table-head-bg)] px-2 py-1 text-right text-xs font-semibold text-[var(--table-head-fg)]">Pcs</th>
                              <th className="border border-[var(--table-head-border)] bg-[var(--table-head-bg)] px-2 py-1 text-right text-xs font-semibold text-[var(--table-head-fg)]">Kg</th>
                            </tr>
                          </thead>
                          <tbody>
                            {f.map((z) => {
                              const v = l.sizes[sizeKey(z)] ?? { pcs: "", kg: "" };
                              const setZ = (patch: Partial<{ pcs: string; kg: string }>) =>
                                update(l.key, { sizes: { ...l.sizes, [sizeKey(z)]: { ...v, ...patch } } });
                              return (
                                <tr key={sizeKey(z)} data-grid-row>
                                  <td className="border border-border px-2 py-1 font-medium">{z.size_name}</td>
                                  <td className="border border-border px-2 py-1 text-right tabular-nums text-muted-foreground">{fmtNumber(z.pieces)}</td>
                                  <td className="border border-border p-0">
                                    <Input type="number" min={0} step={1} inputMode="numeric" aria-label={`${l.item}, ${z.size_name} pieces`} className="h-8 text-right tabular-nums" required={num(v.kg) > 0} value={v.pcs} onChange={(e) => setZ({ pcs: e.target.value })} />
                                  </td>
                                  <td className="border border-border p-0">
                                    <Input type="number" min={0} inputMode="decimal" aria-label={`${l.item}, ${z.size_name} kg`} className="h-8 text-right tabular-nums" value={v.kg} onChange={(e) => setZ({ kg: e.target.value })} />
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2 px-2.5 py-2 text-sm">
                        <span className="text-muted-foreground">The delivery sent no sizes — pieces for the whole line:</span>
                        <Input type="number" min={1} step={1} inputMode="numeric" aria-label={`${l.item}, pieces`} className="h-8 w-28 text-right tabular-nums" required={receivedOf(l) > 0} value={l.pieces} onChange={(e) => update(l.key, { pieces: e.target.value })} />
                        <span className="text-muted-foreground">pcs</span>
                      </div>
                    )}
                  </section>
                );
              })}
          </div>
        ) : null}

        {chain && lines.length > 0 ? (
          <div className={cn(DOC_RULE, "space-y-1.5 p-2", DENSE)}>
            <p className="px-1 text-xs font-semibold text-muted-foreground">Stage weights — the processor&apos;s in and out at every step</p>
            {lines.map((l) => {
              const calc = stagesOf(l);
              const sum = stageSummary(calc);
              const open = fold.isOpen(l.key);
              const typed = calc.some((c) => c.delivered_kg != null);
              const anyOver = calc.some((c) => c.over);
              const rows: StepRow[] = calc.map((c, i) => ({ ...c, key: `${l.key}-${c.sno}`, lineKey: l.key, index: i, item: l.item }));
              return (
                <section key={l.key} className="rounded-lg border border-[#dde4eb]" {...fold.focusProps(l.key)}>
                  {/* button-shape: exempt -- a fold's full-width header row, not an action button */}
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-expanded={open}
                    onClick={() => fold.toggle(l.key)}
                    className="flex w-full min-w-0 items-center gap-2 px-2.5 py-1.5 text-left text-sm hover:bg-muted/40"
                  >
                    {open ? <ChevronDown className="size-4 shrink-0" /> : <ChevronRight className="size-4 shrink-0" />}
                    <Truncated className="min-w-0 flex-1 font-medium">{l.item}</Truncated>
                    <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                      {fmtNumber(sum.sent)} → {typed ? fmtNumber(sum.received) : "—"} kg
                      {typed && sum.loss_pct != null ? ` · loss ${fmtNumber(sum.loss)} kg (${fmtNumber(sum.loss_pct)}%)` : ""}
                    </span>
                    {typed ? (
                      sum.over ? (
                        <StatusPill tone="warning">Over limit</StatusPill>
                      ) : anyOver ? (
                        <StatusPill tone="warning">Step over</StatusPill>
                      ) : (
                        <StatusPill tone="success">OK</StatusPill>
                      )
                    ) : null}
                  </button>
                  {open ? (
                    <div className="border-t border-[#dde4eb] p-1.5">
                      {/* default-row: exempt -- one row per chain step, derived from the DC; nothing is added here */}
                      <ChildGrid<StepRow>
                        columns={stepColumns}
                        rows={rows}
                        tableFrom="5xl"
                        flatRows
                        hideAdd
                        hideRemove
                        keepOne={false}
                        onAdd={() => false}
                        onRemove={() => {}}
                        frameless
                        headerClassName={GRID_HEAD}
                      />
                      {typed ? (
                        <p className={cn("px-1 pt-1.5 text-xs tabular-nums", sum.over ? "font-semibold text-warning" : "text-muted-foreground")}>
                          Sent {fmtNumber(sum.sent)} kg → received {fmtNumber(sum.received)} kg · total loss {fmtNumber(sum.loss)} kg
                          {sum.loss_pct != null ? ` (${fmtNumber(sum.loss_pct)}%)` : ""} · allowed {fmtNumber(sum.allowed)}% compounded
                          {sum.over ? " — OVER LIMIT (flagged on the bill, not blocked)" : ""}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>
        ) : null}

        <div className={DOC_BOTTOM_BAR} data-focus-region="footer">
          <DocTotals
            items={[
              ["Lines", lines.length],
              ["Receiving", sending.length],
              ...(pendingCount ? ([["Pending QC", pendingCount]] as [string, number][]) : []),
            ]}
          />
          <div className="flex min-w-0 flex-1">{!isPending ? <DocHint kind={hintKind}>{blocker ?? "Ready to receive"}</DocHint> : null}</div>
          <Button variant="ghost" onClick={() => router.push(home)} disabled={isPending}>
            Cancel
          </Button>
          <Button onClick={post} disabled={!canSave}>
            {isPending ? "Receiving…" : "Receive"}
          </Button>
        </div>
      </div>

      {failFor && failLine ? (
        <ProcessingQcFailedSheet
          key={failFor.seq}
          description={failLine.item}
          kg={receivedOf(failLine)}
          initial={failLine.qcAction ? { action: failLine.qcAction, reason: failLine.qcReason } : null}
          onClose={() => setFailFor(null)}
          onConfirm={(c) => {
            update(failLine.key, { qc: "failed", qcAction: c.action, qcReason: c.reason, bins: [], binId: "" });
            setFailFor(null);
          }}
        />
      ) : null}
      {splitFor && splitLine ? (
        <KnitBinSplitSheet
          key={splitFor.seq}
          origin={splitFor.origin}
          description={splitLine.item}
          parent="Receipt"
          storeId={splitLine.storeId}
          bins={bins}
          value={splitFor.value}
          kg={receivedOf(splitLine)}
          rolls={null}
          onClose={() => setSplitFor(null)}
          onDone={(v) => {
            const picked: ReceiptBin[] = v.map((b) => ({ bin_id: b.bin_id, rolls: b.rolls ?? null, net_kg: b.net_kg }));
            update(splitLine.key, { bins: picked, binId: picked.length === 1 ? picked[0].bin_id : "" });
            setSplitFor(null);
          }}
        />
      ) : null}
    </div>
  );
}
