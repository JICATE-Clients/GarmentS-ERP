"use client";

import { Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CopySourceChooser } from "@/components/orders/copy-source-chooser";
import { SampleThumb } from "@/components/sales/sample-thumb";
import { SampleQueuePill } from "@/components/sales/sample-queue";
import { Truncated } from "@/components/ui/truncated";
import type { BomCopySource } from "@/lib/orders/material-bom-amendment/types";

/**
 * "Copy from…" — pull another order's material list onto this one.
 *
 * The client asked for it by name: a merchandiser retypes ~20 accessory lines
 * per order, and most orders for one buyer use the same trims. Nothing in this
 * repo had a copy feature of any kind before.
 *
 * WHAT IS COPIED IS THE RECIPE, NOT THE PLAN. `copyMaterialBomFrom` hands back
 * the materials, their per-garment ratios and how each splits — never a
 * quantity, because quantities recompute against THIS order's production
 * target. That is what makes copying safe rather than a way to spread one
 * order's numbers onto another.
 *
 * A source is offered only when it is RECORDED and has lines: a draft is
 * someone's half-finished thinking, and copying it spreads the half-finished
 * state to a second order where it is harder to notice.
 *
 * DRAWN LIKE SAMPLE COSTING'S COPY FROM (user 2026-12-01: "use the shared Copy
 * from modal … SMP No, Style No, Customer Name, Progress Status, Sample Picture
 * Thumbnail, no right-hand preview panel"). One list of cards, the same
 * `CopySourceChooser` with no `renderPreview`, so a click selects and the
 * footer's Copy copies. What it copies did NOT change — another Accessories
 * Plan, as before (the user's choice the same day). The amber `BomCopyConfirm`
 * below still asks before replacing lines already on screen.
 */
export function BomCopySheet({
  open,
  onClose,
  sources,
  onPick,
  isPending,
  customerId = null,
  isApproved,
}: {
  open: boolean;
  onClose: () => void;
  sources: BomCopySource[];
  onPick: (bomId: string) => void;
  isPending?: boolean;
  /** This order's customer — their BOMs are listed first and get a filter. */
  customerId?: string | null;
  /** The plan's order is APPROVED — the queue's own test (`raiseFor`), so the
   *  card says what the Accessories Plan list says. */
  isApproved?: (s: BomCopySource) => boolean;
}) {
  const sameCustomer = (s: BomCopySource) => !!customerId && s.customer_id === customerId;
  const customerName = sources.find(sameCustomer)?.customer_name;
  const styleOf = (s: BomCopySource) =>
    s.style_ref_no ? `${s.style_ref_no}${s.style_count > 1 ? ` +${s.style_count - 1}` : ""}` : "—";
  return (
    <CopySourceChooser<BomCopySource>
      open={open}
      onClose={onClose}
      title="Copy from"
      intro="Brings across another plan's trims — materials, per-garment ratios and how each splits. Quantities are recalculated for this order."
      items={sources}
      getId={(s) => s.bom_id}
      searchText={(s) => [s.smp_no, s.style_ref_no, s.customer_name, s.sc_no, s.code]}
      searchPlaceholder="Search SMP No, style, customer or RE No…"
      filters={customerName ? [{ key: "customer", label: "This customer", test: sameCustomer }] : undefined}
      groups={customerName ? [{ label: `This customer · ${customerName}`, test: sameCustomer }] : undefined}
      renderRow={(s) => {
        const approved = !!isApproved?.(s);
        return (
          <span className="flex min-w-0 items-center gap-3">
            <SampleThumb path={s.cover_path} label={s.style_ref_no} />
            {/* THE ROW SELECTS ON CLICK, so `touch={false}`: a press-and-hold
                meant to READ a long style or customer would reveal it and pick
                the source in the same gesture. */}
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 font-mono text-xs font-semibold text-primary">{s.smp_no ?? "—"}</span>
                <Truncated touch={false} text={styleOf(s)} className="block text-sm font-semibold text-foreground" />
              </span>
              <Truncated
                touch={false}
                /* THE RE NO LEADS — it is the plan's own identity and short, so the
                   long customer name is what truncates (revealed on hover). */
                text={`${s.sc_no ?? s.code ?? "—"} · ${s.customer_name ?? "—"} · ${s.line_count} ${s.line_count === 1 ? "trim" : "trims"}`}
                className="mt-0.5 block text-xs text-muted-foreground"
              />
            </span>
            {/* PROGRESS STATUS — the word the Accessories Plan list files it
                under (a recorded plan is Under Progress until its order is
                approved), drawn with the costing chooser's pill. */}
            <SampleQueuePill state={approved ? "updated" : "pending"}>
              {approved ? "Approved" : "Under Progress"}
            </SampleQueuePill>
          </span>
        );
      }}
      onCopy={(id) => onPick(id)}
      copyLabel={(s) => `Copy ${s.sc_no ?? s.code ?? "this plan"}`}
      loadingLabel="Getting its trims…"
      emptyHint="No recorded Accessories Plan to copy from yet."
      isPending={isPending}
    />
  );
}

/**
 * The amber bar that asks before replacing rows already on screen.
 *
 * Lifted from `amendment-screen.tsx`'s order seed, which learned the shape the
 * hard way: it applies NOTHING until the operator confirms, because a
 * half-replaced set of grids is worse than either state on its own.
 */
export function BomCopyConfirm({
  count,
  onAccept,
  onDismiss,
}: {
  count: number;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-warning/40 bg-warning-soft px-3 py-2">
      <Copy className="h-4 w-4 shrink-0 text-warning" aria-hidden />
      <p className="min-w-0 flex-1 text-xs text-foreground">
        This will replace the {count} {count === 1 ? "line" : "lines"} already entered.
      </p>
      <Button size="sm" variant="outline" onClick={onDismiss} type="button">
        Keep mine
      </Button>
      <Button size="sm" onClick={onAccept} type="button">
        Replace
      </Button>
    </div>
  );
}
