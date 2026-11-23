"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChildGrid, type ChildGridColumn } from "@/components/masters/child-grid";
import { Button } from "@/components/ui/button";
import { DENSE, DOC_BOTTOM_BAR, DOC_CHIP, DOC_FRAME, DOC_RULE, DocDateChip, DocHint, DocTotals, GRID_HEAD, type HintKind } from "@/components/purchase/doc-surface";
import { Field, FieldRow, FIELD_WIDTH_CSS } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Truncated } from "@/components/ui/truncated";
import { StoreBinPickCell } from "@/components/purchase/store-bin-editor";
import { useToast } from "@/components/ui/toast";
import { postFabricReturn } from "@/lib/process/fabric-return-actions";
import type { ProcessDc } from "@/lib/stores/process-dc-service";
import type { BinOption, StoreOption } from "@/lib/stores/production-dc-service";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { today } from "@/lib/calendar";
import { fmtNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

type Line = { key: string; item: string; uom: string | null; lot: string | null; left: number; back: string; storeId: string; binId: string };

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const num = (v: string) => {
  const x = Number(v);
  return v.trim() === "" || !Number.isFinite(x) ? 0 : x;
};

/**
 * FABRIC RETURN (0877, doc/process/processing-store-plan.md gap 4) — fabric a processor sends back
 * UNPROCESSED. The same item back, no loss, no bill: the Delivery Return's rule (0797), for a
 * processing DC. Each line takes the kg that came back and the store · bin it goes into; the LOT is
 * the one it was sent on, so it comes back at the stage it was sent at (greige stays greige), and it
 * stays the RE's. Processed fabric is a Fabric Receipt (GRN), not this.
 */
export function FabricReturnForm({ dc, stores, bins, home = "/process/fabric-returns" }: { dc: ProcessDc; stores: StoreOption[]; bins: BinOption[]; home?: string }) {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, start] = useTransition();
  // Never back into Processing (where it is now), Transit or Rejection — the server refuses those too.
  const intoStores = stores.filter((s) => !["processing", "transit", "rejection"].includes(s.store_type));
  const defaultStore = intoStores.find((s) => s.store_type === "material")?.id ?? intoStores[0]?.id ?? "";
  const [returnDate, setReturnDate] = useState(() => today());
  const [partyDc, setPartyDc] = useState("");
  const [lines, setLines] = useState<Line[]>(() =>
    dc.lines
      .map((l) => ({ key: l.id, item: l.item_name, uom: l.uom, lot: l.lot_no, left: r3(l.sent_qty - l.returned_qty), back: "", storeId: defaultStore, binId: "" }))
      .filter((l) => l.left > 0),
  );
  const [dirty, setDirty] = useState(false);
  useUnsavedGuard(dirty || isPending);

  function update(key: string, patch: Partial<Omit<Line, "key">>) {
    setDirty(true);
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }
  const problemOf = (l: Line): string | null => {
    const kg = num(l.back);
    if (kg <= 0) return null;
    if (kg > l.left + 0.0005) return `Only ${fmtNumber(l.left)} is at the processor`;
    if (!l.storeId) return "Pick a store";
    return null;
  };
  const sending = lines.filter((l) => num(l.back) > 0);
  const blocked = sending.some((l) => !!problemOf(l));
  const canSave = !isPending && !!returnDate && sending.length > 0 && !blocked;

  function post() {
    if (!canSave) return;
    start(async () => {
      const res = await postFabricReturn(
        dc.id,
        { return_date: returnDate, party_dc_no: partyDc.trim() || null, notes: null },
        sending.map((l) => ({ dc_line_id: l.key, returned_qty: num(l.back), store_id: l.storeId, bin_id: l.binId || null })),
      );
      if (!res.ok) return toastError(res.error);
      setDirty(false);
      success("Returned — the fabric is back in store at the stage it was sent");
      router.push(home);
    });
  }

  /* Fabric 176 · Lot 112 · At Processor 112 · Returned kg 112 · Store · Bin 176 = 688, + 40 (`#`, no ✕ —
     the rows are the DC's own) = 728 <= 1155 -> tableFrom="5xl". */
  const columns: ChildGridColumn<Line>[] = [
    { header: "Fabric", width: FIELD_WIDTH_CSS.term, cell: (l) => <Truncated className="text-sm">{l.item}</Truncated> },
    { header: "Lot No", width: FIELD_WIDTH_CSS.range, cell: (l) => <span className="text-sm">{l.lot ?? "—"}</span> },
    {
      header: "At Processor",
      width: FIELD_WIDTH_CSS.range,
      align: "right",
      cell: (l) => (
        <span className="tabular-nums text-sm">
          {fmtNumber(l.left)} <span className="text-xs text-muted-foreground">{l.uom ?? ""}</span>
        </span>
      ),
    },
    {
      header: "Returned",
      width: FIELD_WIDTH_CSS.range,
      cell: (l) => (
        <Input
          type="number"
          min="0"
          step="any"
          aria-label={`Returned kg, ${l.item}`}
          aria-invalid={!!problemOf(l) || undefined}
          className={cn("h-8 text-right tabular-nums", problemOf(l) ? "border-danger" : "")}
          title={problemOf(l) ?? undefined}
          value={l.back}
          onChange={(e) => update(l.key, { back: e.target.value })}
        />
      ),
    },
    {
      header: "Store · Bin",
      width: FIELD_WIDTH_CSS.term,
      // pick-once: exempt -- several lines may go back into the same store and bin
      cell: (l) => (
        <StoreBinPickCell
          description={l.item}
          parent="Return"
          stores={intoStores}
          storeId={l.storeId}
          onStore={(v) => update(l.key, { storeId: v, binId: "" })}
          bins={bins}
          binId={l.binId}
          onBin={(v) => update(l.key, { binId: v })}
        />
      ),
    },
  ];

  const blocker = sending.length === 0 ? "Enter the kg that came back on at least one line" : blocked ? "Fix the lines marked in red" : null;
  const hintKind: HintKind = canSave ? "ready" : blocked ? "md" : "todo";

  return (
    <div data-focus-scope>
      <div className={cn("max-w-[64rem]", DOC_FRAME)}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 px-4 py-2.5">
          <h2 className="text-base font-bold">Fabric Return</h2>
          <span className={DOC_CHIP} title="DC No">
            {dc.code ?? "—"}
          </span>
          <DocDateChip
            id="frt-date"
            label="Return Date"
            value={returnDate}
            onChange={(v) => {
              setDirty(true);
              setReturnDate(v);
            }}
          />
          <span className={DOC_CHIP} title="Processor · process · delivery">
            {dc.vendor_name} · {(dc.process_type ?? "").toUpperCase()} · {dc.process_order_code ?? "—"}
          </span>
        </div>

        <div className={cn(DOC_RULE, "px-4 py-2.5")}>
          <FieldRow>
            <Field label="Processor DC No" w="code" htmlFor="frt-pdc">
              <Input
                id="frt-pdc"
                value={partyDc}
                onChange={(e) => {
                  setDirty(true);
                  setPartyDc(e.target.value);
                }}
              />
            </Field>
          </FieldRow>
        </div>

        <div className={cn(DOC_RULE, "min-w-0 p-2", DENSE)}>
          {lines.length === 0 ? (
            <p className="grid min-h-40 place-items-center p-6 text-center text-sm text-muted-foreground">Nothing on this DC is still at the processor.</p>
          ) : (
            <>
              <p className="px-1 pb-1.5 text-xs text-muted-foreground">Unprocessed fabric only — processed fabric is received on Fabric Receipt (GRN). Blank = nothing back on that line.</p>
              {/* default-row: exempt -- the rows are the DC's own lines, derived; nothing is added here */}
              <ChildGrid<Line>
                columns={columns}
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

        <div className={DOC_BOTTOM_BAR} data-focus-region="footer">
          <DocTotals
            items={[
              ["Lines", lines.length],
              ["Returning", sending.length],
            ]}
          />
          <div className="flex min-w-0 flex-1">{!isPending ? <DocHint kind={hintKind}>{blocker ?? "Ready to return"}</DocHint> : null}</div>
          <Button variant="ghost" onClick={() => router.push(home)} disabled={isPending}>
            Cancel
          </Button>
          <Button onClick={post} disabled={!canSave}>
            {isPending ? "Returning…" : "Post Return"}
          </Button>
        </div>
      </div>
    </div>
  );
}
