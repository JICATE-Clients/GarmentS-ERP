"use client";

import { useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useCreateIntent } from "@/lib/use-create-intent";
import { useUnsavedGuard } from "@/lib/reload-guard";
import { useRegisterShortcut } from "@/lib/shortcuts";
import { today } from "@/lib/calendar";
import { fmtDate } from "@/lib/format";
import { cancelOrder } from "@/lib/orders/cancellations/actions";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { ListBand } from "@/components/ui/list-band";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Truncated } from "@/components/ui/truncated";
import { DataTable, type Column } from "@/components/ui/data-table";
import { FilterBar } from "@/components/ui/filter-bar";
import { CalendarRange, Users } from "lucide-react";
import {
  createdByFacet,
  createdDateFacet,
  flagFacet,
  useFacetFilter,
  type FacetGroup,
} from "@/components/ui/filter-drawer";
import { withCreatedColumns } from "@/components/ui/created-columns";
import { RowActions } from "@/components/ui/row-actions";
import { rowActionsColumn } from "@/components/ui/row-actions-column";
import { RecordPicker } from "@/components/masters/record-picker";
import type {
  CancellationRow,
  OrderOption,
  BuyerOption,
} from "@/lib/orders/cancellations/service";

interface Props {
  cancellations: CancellationRow[];
  orders: OrderOption[];
  buyers: BuyerOption[];
  /** THE SAMPLE ENTRY BAND (2026-11-30, Orders wave) — the page's name and
   *  its header actions; the table draws the band around itself. */
  title: string;
  actions?: ReactNode;
}

/**
 * THE ENTRY IS THE TABLE'S FIRST ROW (client 2026-09-22, screenshot 123236:
 * "cancellation la antha card la irukka data lam antha table la varanum, card
 * la vara koodathu" — the fields in that card go in the table, not in a card).
 *
 * Third home for the same six fields in three days, and each move was the
 * client's. They began as a full-width card between the header and the table
 * ("the form layout inside the entry listings show, please fix it", 2026-09-20)
 * and went into a `Sheet`; the Sheet is what was called "the card" today. What
 * the client is describing is the legacy RP screen, where a cancellation is a
 * line typed straight into the register — so the register's first row IS the
 * entry: the same columns, with a box in each cell instead of a value, and
 * "Cancel order" where the row's actions sit. No "+ New cancellation" button
 * and nothing that opens: the row is always there, which is also the
 * "editable sub-tables open with a row" rule (AGENTS.md) applied to a
 * listing that takes entries.
 *
 * ONE ROW, NOT A GRID. A cancellation is written one at a time — `cancelOrder`
 * flips the order to Cancelled and there is nothing to batch — so this is a
 * single entry row that clears itself after each save, not a `ChildGrid` of
 * pending lines. The saved rows beneath it are read-only, as they were.
 *
 * `useUnsavedGuard(dirty || isPending)`: the auto-reload guard, since the Sheet
 * that used to register itself is gone (AGENTS.md, "Auto-reload guard").
 *
 * WIDTHS — NO SIDEWAYS SCROLLBAR (client 2026-09-22: "compact aa venum, scroll
 * bar irukka koodathu"). The first cut carried the Sheet's widths across
 * (range · party · party · term · code · name = 1120px of boxes) and the row
 * ran past the pane behind `DataTable`'s `overflow-x-auto`. The pane this
 * table gets is ~1250px (a 1536px viewport less the sidebar and the page
 * gutters); against it:
 *   nine cells x `dense` padding (px-2, 16px)                         144
 *   row actions column, `w-32`                                        128
 *   Created Date + Created User (`withCreatedColumns`, text)        ~170
 *   the six boxes: Cancel No num 72 · RE No code 144 · Customer code 144
 *                  · Order No code 144 · Date code 144 · Remarks code 144   792
 *                                                                   ≈ 1234
 * so the row fits with ~16px to spare. Every step is one of `lib/ui/sizes.ts`'s
 * seven; Customer and Remarks are the two that gave the most (200 → 144 and
 * 288 → 144), and both are the kind of value that truncates and reveals on
 * hover — a picker, and a phrase. Cancel No holds "(auto)" and nothing else,
 * so `num`. Widen any of these and the scrollbar is back before the widening
 * is visible.
 */
/**
 * THE GROUPED DRAWER (user, 2026-09-23: "implement the Material BOM filter in
 * every Orders child"). This list had no filter at all; every facet reads a
 * field the row already carries, so none costs a query. A cancellation has no
 * status of its own (every row IS a cancellation) and no delivery date, so the
 * two questions are "when" and "whose".
 */
const CANCELLATION_FACETS: FacetGroup<CancellationRow>[] = [
  {
    title: "Dates",
    icon: <CalendarRange />,
    facets: [
      { key: "cancelled", label: "Cancel Date", all: "Any date", wide: true, date: (r) => r.cancelled_date },
      createdDateFacet(),
      createdByFacet(),
    ],
  },
  {
    title: "Customer & remarks",
    icon: <Users />,
    facets: [
      {
        key: "customer",
        label: "Customer",
        all: "All customers",
        wide: true,
        value: (r) => r.sales_orders?.buyers?.name,
      },
      flagFacet("remarks", "Remarks", (r) => !!r.remarks?.trim(), "Has remarks", "No remarks"),
    ],
  },
];

const ENTRY_ID = "__entry__";
const isEntry = (r: CancellationRow) => r.id === ENTRY_ID;

export function CancellationsTable({ cancellations, orders, buyers, title, actions }: Props) {
  /* THE GROUPED DRAWER filters the SAVED rows only — the entry row above
     them is where the next one is typed, and it never filters away. */
  const [query, setQuery] = useState("");
  const facets = useFacetFilter(cancellations, CANCELLATION_FACETS);
  const matchesFacets = facets.matches;
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return cancellations.filter((r) => {
      if (!matchesFacets(r)) return false;
      if (!needle) return true;
      return [r.code, r.sales_orders?.order_number, r.order_no, r.sales_orders?.buyers?.name].some((v) =>
        (v ?? "").toLowerCase().includes(needle),
      );
    });
  }, [cancellations, query, matchesFacets]);
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const [isPending, startTransition] = useTransition();

  const [orderId, setOrderId] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [orderNo, setOrderNo] = useState("");
  // The FACTORY's today, not `toISOString()`'s UTC day — which read
  // yesterday for the first 5½ hours of every IST day (screenshot 2965).
  const [cancelledDate, setCancelledDate] = useState(() => today());
  const [remarks, setRemarks] = useState("");

  const dirty = !!orderId || !!customerId || !!orderNo || !!remarks;
  useUnsavedGuard(dirty || isPending);

  // RE No picker items: {id, code: order_number, name: buyer_name}.
  const orderItems = useMemo(
    () =>
      orders.map((o) => ({
        id: o.id,
        code: o.order_number,
        name: o.buyer_name ?? "(no buyer)",
      })),
    [orders],
  );
  const buyerItems = useMemo(
    () => buyers.map((b) => ({ id: b.id, code: b.code, name: b.name })),
    [buyers],
  );

  /* "New Cancellation" from the sidebar / command palette lands on the entry
     row's first typed field rather than opening anything — there is nothing
     to open. `useCreateIntent` reads the `?new=` param exactly as it did for
     the Sheet. */
  useCreateIntent(() => {
    const first = document.getElementById("goc-order") as HTMLElement | null;
    first?.focus();
  });

  function reset() {
    setOrderId(null);
    setCustomerId(null);
    setOrderNo("");
    setRemarks("");
    setCancelledDate(today());
  }

  // Picking an RE No auto-loads the order's buyer as the Customer.
  function onSelectOrder(id: string | null) {
    setOrderId(id);
    if (id) {
      const o = orders.find((x) => x.id === id);
      if (o?.buyer_id) setCustomerId(o.buyer_id);
    }
  }

  function focusEntry() {
    (document.getElementById("goc-order") as HTMLElement | null)?.focus();
  }

  function handleSubmit() {
    if (isPending) return;
    if (!orderId) {
      toastError("Select the RE No");
      focusEntry();
      return;
    }
    startTransition(async () => {
      const result = await cancelOrder({
        order_id: orderId,
        customer_id: customerId,
        order_no: orderNo || null,
        cancelled_date: cancelledDate,
        remarks: remarks || null,
      });
      if (result.ok) {
        success("Order cancelled");
        reset();
        router.refresh();
        // The row clears for the next one — the cursor goes back to its start.
        focusEntry();
      } else {
        toastError(result.error);
      }
    });
  }

  /* ENTER WAS A DEAD KEY ON THIS ROW (client 2026-10-22). The entry sits on a
     LISTING — no footer, no form, no registered save — so `canSubmitSurface`
     answered false and `enterAdvances` left the key alone in every box. Same
     answer as the TCS / GST assign screens: register "save", and Enter walks
     RE No → Customer → Order No → Date → Remarks and cancels off the last one
     (Ctrl+S too). Only while the row holds something, so Enter in the search
     box stays inert on an untouched page. */
  useRegisterShortcut("save", handleSubmit, dirty);

  /* THE SAVED ROWS' CELLS — unchanged from the server-rendered table this
     replaces; only the entry row is new. */
  const columns: Column<CancellationRow>[] = [
    {
      header: "Cancel No",
      cell: (row) =>
        isEntry(row) ? (
          <Field w="num">
            <Input id="goc-cancelno" value="(auto)" readOnly aria-label="Cancel No" />
          </Field>
        ) : (
          <span className="font-mono text-xs font-medium text-primary">{row.code ?? "—"}</span>
        ),
    },
    {
      header: "RE No",
      // pick-once: exempt -- picks the one record this entry is for — there are no sibling rows
      cell: (row) =>
        isEntry(row) ? (
          /* `compact` — NO LABEL OF ITS OWN INSIDE THE CELL (client
             2026-09-22: "RE No * / Customer — remove this 2 heading in table
             inside"). The column header is the visible name; the picker's
             `label` stays as its accessible name and its "— Select … —"
             placeholder. The `*` goes with the label; `required` still holds
             the cursor and the Save is still gated on the value.
             `identity="code"`: on an RE No the CODE is the identity and the
             name is the customer, so without it five orders for one buyer all
             read alike. */
          <Field w="code">
            <RecordPicker
              id="goc-order"
              label="RE No"
              compact
              identity="code"
              items={orderItems}
              value={orderId}
              onChange={onSelectOrder}
              required
            />
          </Field>
        ) : (
          <span className="font-mono text-xs">{row.sales_orders?.order_number ?? "—"}</span>
        ),
    },
    {
      header: "Customer",
      // pick-once: exempt -- picks the one record this entry is for — there are no sibling rows
      cell: (row) =>
        isEntry(row) ? (
          <Field w="code">
            <RecordPicker
              label="Customer"
              compact
              items={buyerItems}
              value={customerId}
              onChange={setCustomerId}
            />
          </Field>
        ) : (
          <span className="text-sm">{row.sales_orders?.buyers?.name ?? "—"}</span>
        ),
    },
    {
      header: "Order No",
      cell: (row) =>
        isEntry(row) ? (
          <Field w="code">
            <Input
              id="goc-orderno"
              value={orderNo}
              onChange={(e) => setOrderNo(e.target.value)}
              aria-label="Order No"
            />
          </Field>
        ) : (
          <span className="text-sm">{row.order_no ?? "—"}</span>
        ),
    },
    {
      header: "Date",
      /* LEFT, LIKE EVERY OTHER COLUMN (client 2026-09-22: "date heading
         align — do this correct, input field"). The Sheet-era table
         right-aligned this column, which was fine for a column of values; with
         an input box in the first row the header sat over the box's right
         edge and the box hung off the left of it. Header, box and the dates
         beneath now share one left edge. */
      cell: (row) =>
        isEntry(row) ? (
          /* `required` on the Field, not a `*` typed anywhere — the prop holds
             the cursor on a blank box (AGENTS.md, "Mandatory fields"). */
          <Field required w="code">
            <Input
              id="goc-date"
              type="date"
              value={cancelledDate}
              onChange={(e) => setCancelledDate(e.target.value)}
              required
              aria-label="Date"
            />
          </Field>
        ) : (
          <span className="tabular-nums text-xs text-muted-foreground">
            {fmtDate(row.cancelled_date)}
          </span>
        ),
    },
    {
      header: "Remarks",
      cell: (row) =>
        isEntry(row) ? (
          /* An `Input`, not the Sheet's `Textarea`: a table row is one line
             tall, and a remark on a cancellation is a phrase. */
          <Field w="code">
            <Input
              id="goc-remarks"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              aria-label="Remarks"
            />
          </Field>
        ) : (
          // `truncate` + a `title` is an ellipsis with a tooltip the keyboard
          // and touch can never reach. <Truncated> writes the clamp itself,
          // measures the box, and reveals on hover OR press-and-hold — and only
          // when something is actually hidden (AGENTS.md, "Truncated values").
          <Truncated
            text={row.remarks ?? "—"}
            className="block max-w-[16rem] text-sm text-muted-foreground"
          />
        ),
    },
    /* The entry row's action is its Save; a saved row is view only — this list
       has no detail route to edit into, and no delete action exists for the
       record. The eye still earns its place: it answers "what is in this row?"
       without opening anything. */
    rowActionsColumn(
      (row) =>
        isEntry(row) ? (
          <Button size="sm" onClick={handleSubmit} disabled={isPending || !orderId}>
            {isPending ? "Cancelling…" : "Cancel order"}
          </Button>
        ) : (
          <RowActions label={row.code} />
        ),
      /* `w-32`, not the default `w-40`: the widest thing here is the entry
         row's "Cancel order" (~100px), and the 32px were part of the
         scrollbar — see the width table above. */
      "w-32",
    ),
  ];

  /* `withCreatedColumns` reads the SAVED rows for `hasCreatedInfo`, so the
     entry sentinel — which carries no `created_at` — cannot switch the two
     columns off; its own cells there are blanked below rather than showing
     the dash a saved row without a creator shows. */
  const withCreated = withCreatedColumns(columns, cancellations).map((c) =>
    c.header.startsWith("Created")
      ? { ...c, cell: (r: CancellationRow) => (isEntry(r) ? null : c.cell(r)) }
      : c,
  );

  /* A sentinel row, not state: it carries nothing but its id, and every cell
     above reads the entry's values from this component's own state. */
  const rows: CancellationRow[] = [{ id: ENTRY_ID } as CancellationRow, ...filtered];

  return (
    <ListBand title={title} actions={actions} toolbar={
      <FilterBar
        searchWide
        search={query}
        onSearch={setQuery}
        searchPlaceholder="Search Cancel No, RE No, Order No or customer…"
        activeCount={facets.activeCount}
        onReset={facets.activeCount ? facets.reset : undefined}
        panel={facets.panel}
        right={`${filtered.length} of ${cancellations.length}`}
      />
    }>
      <DataTable
        columns={withCreated}
        rows={rows}
        getKey={(row) => row.id}
        /* `dense`: px-2 cells, the padding half of the width table above. */
        dense
        /* The entry row reads as the place to type, not as a record: tinted,
           and its cells vertically centred on the boxes. */
        rowClassName={(row) => (isEntry(row) ? "bg-primary/5 align-middle" : undefined)}
        empty={cancellations.length ? "No cancellations match these filters." : "No cancellations yet."}
      />
    </ListBand>
  );
}
