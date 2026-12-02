"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { useToast } from "@/components/ui/toast";
import { deleteKnittingOrder, reopenKnittingOrder, undoCancelKnittingOrder } from "@/lib/production/knitting-actions";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { CalendarRange, FileText, Package, Plus, RotateCcw, Truck, Users } from "lucide-react";
import { buttonClasses } from "@/components/ui/button";
import type { KnitBalanceRow } from "@/lib/production/knitting-service";
import { ToggleGroup } from "@/components/ui/segmented";
import { RowActions, RowIconAction } from "@/components/ui/row-actions";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { fmtDate, fmtNumber } from "@/lib/format";
import { statusTone } from "@/lib/ui/status-tone";
import { FilterBar } from "@/components/ui/filter-bar";
import { ListBand } from "@/components/ui/list-band";
import { createdByFacet, urgencyFacet, useFacetFilter, type FacetGroup } from "@/components/ui/filter-drawer";
import { KNIT_STATUS_LABELS, type KnittingOrderListRow, type KnittingOrderStatus } from "@/lib/production/knitting-types";

const BASE = "/process/knitting-hub";

/* THE ORDERS FILTER DRAWER (user 2026-11-14, screenshot 4191: "follow the existing filter criteria
   and UI, take reference from the Orders module"). The same `useFacetFilter` panel every Orders list
   draws — three titled groups, first facet wide, options only from the rows, counted where the
   facet is a state. It replaces Session 2's hand-rolled Category / Knitter / Stock / KO Date selects. */
const KO_STATUSES: KnittingOrderStatus[] = ["draft", "issued", "in_process", "partially_received", "received", "closed", "cancelled"];
type YarnIssueState = "not_sent" | "part_sent" | "all_sent" | "own_yarn";
const yarnIssueOf = (r: KnittingOrderListRow): YarnIssueState =>
  r.is_by_vendor
    ? "own_yarn"
    : r.yarn_issued_kg <= 0.0005
      ? "not_sent"
      : r.yarn_pending_kg > 0.0005
        ? "part_sent"
        : "all_sent";
/** Distinct values across a list field of every row — a facet offers only what the rows hold. */
const listOptions = (rows: KnittingOrderListRow[], get: (r: KnittingOrderListRow) => string[]) =>
  [...new Set(rows.flatMap(get))].sort((a, b) => a.localeCompare(b)).map((v) => ({ value: v, label: v }));

/* RE OPTIONS READ "RE No · Fabric Category" (client 2026-11-19, buyer dropped 2026-11-20: the Buyer
   filter sits beside every list this label feeds, so repeating the buyer on each option was clutter),
   and an order knitted for no RE reads "General Work (No RE)" — never a blank or "(no RE No)". The
   VALUE stays the RE number, so picking an RE matches on the number alone and a no-RE order never
   matches one. */
export const NO_RE_LABEL = "General Work (No RE)";
const NO_RE = "__no_re__";
export type KnitReInfo = { re_no: string; buyer: string | null; categories: string[] };
/** One entry per RE on the order, with its buyer (the garment order's customer) and its fabric categories. */
export const reInfosOf = (r: KnittingOrderListRow): KnitReInfo[] => r.re_details;
export const reInfoLabel = (i: KnitReInfo) => [i.re_no, i.categories.join(", ") || null].filter(Boolean).join(" · ");
/** Buyers of an order — per RE when known, else the row's list. */
const buyersOf = (r: KnittingOrderListRow) => {
  const per = reInfosOf(r).map((i) => i.buyer).filter((b): b is string => !!b);
  return [...new Set(per.length ? per : r.buyer_names)];
};
/** The RE facet's options across every row, narrowed to the chosen buyer (AGENTS.md "Cascading filters"). */
function reOptions(rows: KnittingOrderListRow[], buyer: string) {
  const byRe = new Map<string, { buyer: Set<string>; cats: Set<string> }>();
  let noRe = false;
  for (const r of rows) {
    if (buyer && !buyersOf(r).includes(buyer)) continue;
    if (!r.re_numbers.length) noRe = true;
    for (const i of reInfosOf(r)) {
      const e = byRe.get(i.re_no) ?? { buyer: new Set<string>(), cats: new Set<string>() };
      if (i.buyer) e.buyer.add(i.buyer);
      i.categories.forEach((c) => e.cats.add(c));
      byRe.set(i.re_no, e);
    }
  }
  const opts = [...byRe.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    // THE RE No ALONE (user 2026-11-21, screenshot 4292): the categories made every option read
    // "HO/RE/26-27/0039 · 1X1 LYCRA RIB, SI…"; the Category filter is where they are chosen.
    .map(([re]) => ({ value: re, label: re }));
  return noRe ? [...opts, { value: NO_RE, label: NO_RE_LABEL }] : opts;
}

function koFacets(rows: KnittingOrderListRow[], buyer: string): FacetGroup<KnittingOrderListRow>[] {
  return [
    {
      title: "Status & dates",
      icon: <CalendarRange />,
      facets: [
        {
          key: "status",
          label: "Status",
          all: "All statuses",
          wide: true,
          counted: true,
          options: KO_STATUSES.map((st) => ({ value: st, label: KNIT_STATUS_LABELS[st] })),
          match: (r, v) => r.status === v,
        },
        { key: "koDate", label: "KO Date", all: "Any date", date: (r) => r.order_date },
        { key: "delivery", label: "Delivery Date", all: "Any date", date: (r) => r.expected_date },
      ],
    },
    {
      title: "Party & fabric",
      icon: <Users />,
      facets: [
        { key: "knitter", label: "Knitter", all: "All knitters", wide: true, value: (r) => r.vendor_name },
        // Buyer before RE No: the RE list narrows to the chosen buyer.
        { key: "buyer", label: "Buyer", all: "All buyers", options: listOptions(rows, buyersOf), match: (r, v) => buyersOf(r).includes(v) },
        {
          key: "re",
          label: "RE No",
          all: "All REs",
          options: reOptions(rows, buyer),
          match: (r, v) => (v === NO_RE ? r.re_numbers.length === 0 : r.re_numbers.includes(v)),
        },
        {
          key: "category",
          label: "Category",
          all: "All categories",
          options: listOptions(rows, (r) => r.categories.map((c) => c.name)),
          match: (r, v) => r.categories.some((c) => c.name === v),
        },
      ],
    },
    {
      title: "Yarn & stock",
      icon: <Package />,
      facets: [
        {
          key: "yarn",
          label: "Yarn Issue",
          all: "Any",
          wide: true,
          counted: true,
          options: [
            { value: "not_sent", label: "Not sent yet" },
            { value: "part_sent", label: "Part sent" },
            { value: "all_sent", label: "Fully sent" },
            { value: "own_yarn", label: "Knitter's own yarn" },
          ],
          match: (r, v) => yarnIssueOf(r) === v,
        },
        {
          key: "stock",
          label: "Stock",
          all: "Any",
          counted: true,
          options: [
            { value: "available", label: "Available" },
            { value: "deficit", label: "Deficit" },
            { value: "none", label: "Nothing to issue" },
          ],
          match: (r, v) => (v === "none" ? r.stock_status === null : r.stock_status === v),
        },
        urgencyFacet((r) => r.expected_date),
        createdByFacet(),
      ],
    },
  ];
}

/** To Program rows are RE balances, not orders — their own small drawer. */
const BALANCE_FACETS: FacetGroup<KnitBalanceRow>[] = [
    {
      title: "RE & fabric",
      icon: <Users />,
      facets: [
        { key: "customer", label: "Customer", all: "All customers", wide: true, value: (b) => b.customer },
        { key: "re", label: "RE No", all: "All REs", value: (b) => b.re_no },
        { key: "fabric", label: "Fabric", all: "All fabrics", value: (b) => b.fabric_name },
      ],
    },
];

export function KnittingOrdersList({
  rows,
  canEdit,
  canDelete = false,
  balances = [],
  canCreate = false,
}: {
  rows: KnittingOrderListRow[];
  canEdit: boolean;
  canDelete?: boolean;
  /** RE fabric kg not yet on any Knitting Order — the To Program view (0847). */
  balances?: KnitBalanceRow[];
  canCreate?: boolean;
}) {
  const router = useRouter();
  const [reopenPending, startTransition] = useTransition();
  const { success, error: toastError } = useToast();
  /* STRICT LIFO (user 2026-11-19, 0873 — REVERSES 0849's "delete at any stage, reverse all"). A Knitting
     Order is deleted only once nothing stands on it: its fabric receipts deleted, a closed order reopened
     first. ONE STEP RELAXED (user 2026-11-20, 0914): a yarn DC still out no longer blocks — Delete undoes
     it through the Undo DC button's own function, yarn back to its bin, and the confirm says so. Those rows keep the bin GREYED with the next step (AGENTS.md "Row
     actions": hiding is for missing permission only); knitting_order_delete re-checks and names the
     receipt or DC in its own sentence. */
  const deleteBlocked = (r: KnittingOrderListRow): string | null =>
    r.status === "closed" || r.status === "received"
      ? "Closed — reopen it, delete its receipts and undo its yarn DCs first"
      : r.status === "partially_received"
        ? "Fabric Receipt is already linked — delete the Fabric Receipt first (Reverse Delete)"
        : null;
  /* 0914: the confirm names what Delete will also do, so undoing the yarn DC is never a surprise. */
  const deleteLabelOf = (r: KnittingOrderListRow): string =>
    r.status === "in_process" && r.yarn_issued_kg > 0 ? `Delete — ${fmtNumber(r.yarn_issued_kg)} kg yarn back to store` : "Delete";
  const remove = (r: KnittingOrderListRow) =>
    startTransition(async () => {
      const res = await deleteKnittingOrder(r.id);
      if (res.ok) {
        success(`${r.code ?? "Knitting order"} deleted`);
        router.refresh();
      } else toastError(res.error);
    });
  /* REOPEN (user 2026-11-17, 0856): a closed order's write-off is reversed and it takes receipts
     again — so a wrong receipt can be deleted and the order closed afresh. A reason is asked. */
  /* UNDO CANCEL (0912, QA 2026-11-19 #5): the same dialog brings a CANCELLED order back — to Draft
     when nothing came back before the cancel, else open, so its receipts and returns can be corrected.
     Which one is the row's own status, never a second state. */
  const [reopening, setReopening] = useState<KnittingOrderListRow | null>(null);
  const [reopenReason, setReopenReason] = useState("");
  const uncancel = reopening?.status === "cancelled";
  const reopen = (r: KnittingOrderListRow) =>
    startTransition(async () => {
      if (r.status === "cancelled") {
        const res = await undoCancelKnittingOrder(r.id, reopenReason);
        if (!res.ok) return toastError(res.error);
        success(
          res.status === "draft"
            ? `${r.code ?? "Knitting order"} is back as a draft — issue it and send its yarn again`
            : `${r.code ?? "Knitting order"} is open again — its receipts and yarn returns can be corrected`,
        );
        setReopening(null);
        setReopenReason("");
        router.refresh();
        return;
      }
      const res = await reopenKnittingOrder(r.id, reopenReason);
      if (res.ok) {
        success(`${r.code ?? "Knitting order"} reopened — its write-off is back at the knitter`);
        setReopening(null);
        setReopenReason("");
        router.refresh();
      } else toastError(res.error);
    });
  const [search, setSearch] = useState("");
  // The drawers — both hooks always run (AGENTS.md "Hooks above every early return").
  // RE No / Buyer / Category options come off the rows, so the groups are rebuilt only when they change.
  // The chosen Buyer scopes the RE options; mirrored from the drawer during render (no effect).
  const [buyerScope, setBuyerScope] = useState("");
  const koGroups = useMemo(() => koFacets(rows, buyerScope), [rows, buyerScope]);
  const facets = useFacetFilter(rows, koGroups);
  const pickedBuyer = facets.values.buyer ?? "";
  if (pickedBuyer !== buyerScope) {
    setBuyerScope(pickedBuyer);
    // A held RE that falls out of the new buyer's scope is cleared; one still in scope stays.
    const re = facets.values.re ?? "";
    if (re && !reOptions(rows, pickedBuyer).some((o) => o.value === re)) facets.set("re", "");
  }
  const balFacets = useFacetFilter(balances, BALANCE_FACETS);
  /* YARN TO ISSUE (client recording 2026-11-14): a switch on THIS list, not a new page — narrows
     to the orders still owing yarn. An order clears itself once its yarn is all sent or it is
     closed (the service reports 0 pending for a finished order). */
  const [view, setView] = useState<"all" | "pending" | "program">("all");
  const owes = (r: KnittingOrderListRow) => r.yarn_pending_kg > 0.0005;
  const pendingCount = rows.filter(owes).length;
  const q = search.trim().toLowerCase();
  const filtered = rows.filter(
    (r) =>
      (!q || [r.code, ...r.re_numbers, r.vendor_name, ...buyersOf(r)].some((x) => x?.toLowerCase().includes(q))) &&
      facets.matches(r) &&
      (view === "all" || owes(r)),
  );
  const drawer = view === "program" ? balFacets : facets;

  const columns: Column<KnittingOrderListRow>[] = [
    /* ONE ROW, NOTHING UNDER THE ICONS (user 2026-11-14, screenshot 4190: the columns "folded one
       by one" under the pinned row actions). Fifteen columns cannot sit side by side on a 1920 screen,
       so the dates ride under the KO No, the stock badge under its figure, and the kg headings wrap
       to two lines — each column is as wide as its numbers, not its heading. */
    {
      header: "KO No · Date",
      cell: (r) => (
        <div className="leading-tight">
          <Link href={`${BASE}/${r.id}`} className="font-mono text-xs font-medium text-primary hover:underline">
            {r.code ?? "—"}
          </Link>
          <div className="text-xs tabular-nums text-muted-foreground">
            {fmtDate(r.order_date)}
            {r.expected_date ? ` · Due ${fmtDate(r.expected_date)}` : ""}
          </div>
        </div>
      ),
    },
    {
      header: "RE No",
      cell: (r) =>
        r.order_number ? <span className="text-sm">{r.order_number}</span> : <span className="text-sm text-muted-foreground">{NO_RE_LABEL}</span>,
    },
    { header: "Knitter", className: "whitespace-normal min-w-[7rem]", cell: (r) => <span className="text-sm">{r.vendor_name ?? "—"}</span> },
    { header: "Fabric Kg", align: "right", className: "whitespace-normal min-w-[4.5rem]", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.programmed_kg)}</span> },
    // LIVE YARN ISSUE (Session 2, 2026-11-14): what the program needs, what has left on sent DCs,
    // and what is still to go — 1000 programmed, 500 issued reads 500 pending.
    { header: "Yarn Program (kg)", align: "right", className: "whitespace-normal min-w-[4.5rem]", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.yarn_program_kg)}</span> },
    { header: "Yarn Sent (kg)", align: "right", className: "whitespace-normal min-w-[4.5rem]", cell: (r) => <span className="tabular-nums text-sm">{fmtNumber(r.yarn_issued_kg)}</span> },
    {
      header: "Yarn to be Issued (kg)",
      align: "right",
      className: "whitespace-normal min-w-[4.5rem]",
      cell: (r) => (
        <span className={`tabular-nums text-sm ${r.yarn_pending_kg > 0 ? "font-medium text-warning" : "text-muted-foreground"}`}>
          {fmtNumber(r.yarn_pending_kg)}
        </span>
      ),
    },
    {
      // LIVE STOCK beside the balance (client 2026-11-14): this unit's bins of the yarns still owed.
      header: "Yarn in Store (kg)",
      align: "right",
      className: "whitespace-normal min-w-[5.5rem]",
      cell: (r) =>
        owes(r) ? (
          <div className="flex flex-col items-end gap-0.5">
            <span className={`tabular-nums text-sm ${r.stock_status === "deficit" ? "text-danger" : ""}`}>{fmtNumber(r.yarn_stock_kg)}</span>
            {r.stock_status ? (
              // status-tone: exempt -- a stock-cover flag computed here, not a document status word
              <span title={r.stock_status === "deficit" ? r.stock_short.join("\n") : "This unit's bins hold every yarn still to issue"}>
                <StatusPill tone={r.stock_status === "available" ? "success" : "danger"}>
                  {r.stock_status === "available" ? "Available" : "Deficit"}
                </StatusPill>
              </span>
            ) : null}
          </div>
        ) : (
          <span className="text-sm text-muted-foreground">—</span>
        ),
    },
    { header: "Status", cell: (r) => <StatusPill tone={statusTone(r.status)}>{KNIT_STATUS_LABELS[r.status]}</StatusPill> },
    {
      header: "",
      align: "right",
      cell: (r) => (
        <RowActions
          label={r.code}
          view={false}
          // Report takes the eye's slot (AGENTS.md "Row actions"): the Knitting Analysis.
          lead={
            <>
              {/* QUICK RE-ISSUE (client 2026-11-14): opens the order with every Send Qty already
                  at what is left to send — one click on Delivery Now dispatches it. */}
              {canEdit && owes(r) && r.status !== "draft" ? (
                <RowIconAction label="Send yarn" name={r.code} icon={Truck} onClick={() => router.push(`${BASE}/${r.id}?send=1`)} />
              ) : null}
              {canEdit && r.status === "closed" ? (
                <RowIconAction label="Reopen" name={r.code} icon={RotateCcw} onClick={() => setReopening(r)} />
              ) : null}
              {canEdit && r.status === "cancelled" ? (
                <RowIconAction label="Undo cancel" name={r.code} icon={RotateCcw} onClick={() => setReopening(r)} />
              ) : null}
              <RowIconAction label="Knitting Analysis" name={r.code} icon={FileText} onClick={() => router.push(`${BASE}/${r.id}/report`)} />
            </>
          }
          canEdit={canEdit}
          onEdit={() => router.push(`${BASE}/${r.id}`)}
          editDisabledReason={r.status === "cancelled" ? "Cancelled — read-only" : null}
          canDelete={canDelete}
          onDelete={() => remove(r)}
          deleteDisabledReason={deleteBlocked(r)}
          deleteLabel={deleteLabelOf(r)}
        />
      ),
    },
  ];
  // created-by: exempt -- a balance is computed from the Fabric BOM, not a record anyone created
  const balancesShown = balances.filter(
    (b) => (!q || [b.re_no, b.fabric_name, b.customer].some((x) => x?.toLowerCase().includes(q))) && balFacets.matches(b),
  );
  const balanceColumns: Column<KnitBalanceRow>[] = [
    { header: "RE No", cell: (b) => <span className="text-sm">{b.re_no ?? "—"}</span> },
    { header: "Customer", cell: (b) => <span className="text-sm">{b.customer ?? "—"}</span> },
    {
      header: "Fabric",
      cell: (b) => (
        <span className="text-sm">
          {b.fabric_name}
          <span className="block text-xs text-muted-foreground">
            {[b.finish_dia ? `Fin Dia ${b.finish_dia}` : null, b.width_form === "open_width" ? "Open Width" : b.width_form === "tubular" ? "Tubular" : null].filter(Boolean).join(" · ")}
          </span>
        </span>
      ),
    },
    { header: "Total RE Qty (kg)", align: "right", cell: (b) => <span className="tabular-nums text-sm">{fmtNumber(b.bom_kg)}</span> },
    {
      header: "Already Placed (kg)",
      align: "right",
      cell: (b) => (
        <span className="tabular-nums text-sm">
          {fmtNumber(b.placed_kg)}
          {b.placed_on ? <span className="block text-xs text-muted-foreground">{b.placed_on}</span> : null}
        </span>
      ),
    },
    { header: "Balance to Program (kg)", align: "right", cell: (b) => <span className="tabular-nums text-sm font-medium text-warning">{fmtNumber(b.balance_kg)}</span> },
    {
      header: "",
      align: "right",
      cell: (b) =>
        canCreate ? (
          <Link href={`${BASE}/new?re=${b.sales_order_id}`} className={buttonClasses({ size: "sm", variant: "outline" })}>
            <Plus className="h-4 w-4" aria-hidden />
            Raise KO
          </Link>
        ) : null,
    },
  ];

  return (
    <>
      {/* THE SAMPLE ENTRY BAND (2026-11-30, "apply the status bar … globally"): the
          All / Yarn to Issue / To Program switch and Add Knitting Order on the band,
          search and Filters on the card. The page no longer draws a PageHeader. */}
      <ListBand
        title="Knitting Orders"
        status={
          <ToggleGroup<"all" | "pending" | "program">
            label="Show"
            value={view}
            onChange={setView}
            options={[
              { value: "all", label: `All (${rows.length})` },
              { value: "pending", label: `Yarn to Issue (${pendingCount})` },
              /* TO PROGRAM (user 2026-11-14: RE 13's 157.2 kg was nowhere on this list) — RE fabric
                 kg not yet on any Knitting Order. Not yarn to issue: no KO, so no yarn is owed yet. */
              { value: "program", label: `To Program (${balances.length})` },
            ]}
          />
        }
        actions={
          canCreate ? (
            <Link href="/process/knitting-hub/new" className={buttonClasses({ size: "md" })}>
              <Plus className="h-4 w-4" aria-hidden />
              Add Knitting Order
            </Link>
          ) : null
        }
        toolbar={
          <FilterBar
            search={search}
            onSearch={setSearch}
            searchPlaceholder={view === "program" ? "Search RE No, fabric or customer…" : "Search KO No, RE No, knitter or buyer…"}
            searchWide
            activeCount={drawer.activeCount}
            onReset={drawer.activeCount ? drawer.reset : undefined}
            panel={drawer.panel}
          />
        }
      >
      {view === "program" ? (
        <DataTable
          columns={balanceColumns}
          rows={balancesShown}
          getKey={(b) => `${b.sales_order_id}#${b.key}`}
          empty="Every fabric of the REs being knitted is on a Knitting Order (or short-closed)."
        />
      ) : (
        <DataTable
          columns={withCreatedColumns(columns, filtered)}
          rows={filtered}
          getKey={(r) => r.id}
          empty={rows.length ? "No knitting orders match these filters." : "No knitting orders yet."}
        />
      )}
      </ListBand>
      <ConfirmDialog
        open={!!reopening}
        title={`${uncancel ? "Undo the cancel of" : "Reopen"} ${reopening?.code ?? "this knitting order"}?`}
        body={
          <div className="space-y-2">
            <p>
              {uncancel
                ? "The order comes back as it was before the cancel: a draft if nothing came back from the knitter (issue it and send yarn again), otherwise open, so its receipts and yarn returns can be corrected. Refused if another order has taken the RE balance since."
                : "The yarn written off at close goes back to the knitter and the order takes receipts again. Posted receipts stay as they are."}
            </p>
            <Field label="Reason" required>
              <Input value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} />
            </Field>
          </div>
        }
        confirmLabel={uncancel ? "Undo cancel" : "Reopen"}
        tone="primary"
        isPending={reopenPending}
        disabled={!reopenReason.trim()}
        onConfirm={() => reopening && reopen(reopening)}
        onCancel={() => {
          setReopening(null);
          setReopenReason("");
        }}
      />
    </>
  );
}
