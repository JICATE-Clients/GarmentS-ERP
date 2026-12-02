"use client";

/**
 * Budget ▸ Copy From — pick an earlier budget and bring its RATES across.
 *
 * THE SHARED CHOOSER (user 2026-12-02: "everywhere implement that finalized costing
 * Copy from UI globally"). This sheet was a `RecordPicker` dropdown in a small sheet —
 * the one Copy from in the app the operator could not search by style or see a picture
 * in. It is now `CopySourceChooser` with `CopySourceCard`, exactly as Sample Costing,
 * Accessories Plan and Fabric Plan draw it: a search box, This customer / Approved
 * filters, one list of cards, and the footer's Copy is what copies.
 *
 * What it copies is unchanged: rates only, matched by `copyRatesFrom`, landing in the
 * budget's own state and written by the budget's own Save — this sheet saves nothing.
 */

import { useEffect, useState } from "react";
import { CopySourceCard, CopySourceChooser } from "@/components/orders/copy-source-chooser";
import type { SampleCardState } from "@/components/sales/sample-queue";
import { fmtDate } from "@/lib/format";
import { listCopyableBudgets } from "@/lib/orders/budget/actions";
import { budgetStatusText, type BudgetStatus, type CopyableBudget } from "@/lib/orders/budget/types";

// status-tone: exempt -- a Copy from card state (SampleCardState), not a status tone.
/** The pill a budget's card draws — the budget's own word, on the costing chooser's colours. */
const PILL: Record<BudgetStatus, SampleCardState> = {
  draft: "pending",
  submitted: "draft",
  approved: "updated",
  rejected: "neutral",
};

export function CopyFromSheet({
  open,
  onClose,
  excludeId,
  origin,
  isPending,
  onCopy,
  customerName = null,
}: {
  open: boolean;
  onClose: () => void;
  /** The budget being edited — copying a budget onto itself is a no-op that
   *  reads as a result. */
  excludeId: string | null;
  origin?: DOMRect | null;
  isPending: boolean;
  onCopy: (budgetId: string) => void;
  /** This budget's customer — their budgets are listed first and get a filter. */
  customerName?: string | null;
}) {
  const [budgets, setBudgets] = useState<CopyableBudget[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    listCopyableBudgets().then((res) => {
      if (!live) return;
      // A FAILED LOAD IS AN ERROR, NOT AN EMPTY LIST — "nothing to copy from" and
      // "could not ask" must not look alike.
      setLoadError(res.ok ? null : res.error);
      setBudgets(res.ok ? res.budgets.filter((b) => b.id !== excludeId) : []);
    });
    return () => {
      live = false;
    };
  }, [open, excludeId]);

  const sameCustomer = (b: CopyableBudget) => !!customerName && b.first_order?.customer_name === customerName;

  return (
    <CopySourceChooser<CopyableBudget>
      open={open}
      onClose={onClose}
      title="Copy rates from"
      intro="Brings across another budget's rates for the lines that match this one. Quantities stay this budget's own."
      items={budgets}
      getId={(b) => b.id}
      searchText={(b) => [b.code, b.smp_no, b.style_ref_no, b.first_order?.re_no, b.first_order?.customer_name, b.description]}
      searchPlaceholder="Search SMP No, style, customer or RE No…"
      filters={[
        ...(customerName ? [{ key: "customer", label: "This customer", test: sameCustomer }] : []),
        { key: "approved", label: "Approved", test: (b: CopyableBudget) => b.status === "approved" },
      ]}
      groups={customerName ? [{ label: `This customer · ${customerName}`, test: sameCustomer }] : undefined}
      renderRow={(b) => (
        <CopySourceCard
          picture={b.cover_path}
          pictureBucket={b.cover_bucket}
          lead={b.smp_no}
          title={b.style_ref_no}
          meta={[
            b.first_order?.re_no ?? b.code,
            b.order_count > 1 ? `+${b.order_count - 1} more` : null,
            b.first_order?.customer_name,
            fmtDate(b.budget_date),
          ]
            .filter(Boolean)
            .join(" · ")}
          status={{ state: PILL[b.status], label: budgetStatusText(b.status) }}
        />
      )}
      onCopy={(id) => onCopy(id)}
      copyLabel={(b) => `Copy rates from ${b.first_order?.re_no ?? b.code ?? "this budget"}`}
      emptyHint={loadError ?? "No other budget to copy from yet."}
      isPending={isPending}
      origin={origin}
    />
  );
}
