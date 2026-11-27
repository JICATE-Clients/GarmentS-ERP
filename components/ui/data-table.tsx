import { type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { DataTableFrame, type ServerPage } from "@/components/ui/data-table-frame";

/** Columns a phone card moves to its foot line — `createdColumns`' two headers
 *  (components/ui/created-columns.tsx), spelled there and nowhere else. */
const CARD_FOOT_HEADERS = new Set(["Created Date", "Created User"]);
/** Picture columns a phone card floats top-right, unlabelled, so the record's
 *  first lines sit beside it (Order Entry's style thumbnail, 2026-10-03). */
const CARD_MEDIA_HEADERS = new Set(["Thumbnail", "Photo", "Image", "Sketch"]);

export interface Column<T> {
  header: string;
  align?: "left" | "right" | "center";
  cell: (row: T) => ReactNode;
  className?: string;
}

/**
 * Dense, presentational table. Server-renderable (no client state) unless the
 * optional `selectable` row-selection props are supplied (which come from a
 * client parent). Numerics should use align:"right" + tabular-nums in the cell.
 *
 * PAGINATES ITSELF (2026-09-22). Every listing shows one page of the app-wide
 * "Rows per page" (`lib/page-size.ts`) with a `PaginationBar` beneath, and a
 * table that fits on one page is pixel-identical to before. The state lives in
 * `DataTableFrame`, a client component this one hands its RENDERED rows to —
 * see that file for why the split is the only shape that keeps the 58 server
 * pages calling this with `cell` functions working. Before this, 18 lists
 * paginated by hand and ~190 printed every row; same remainder the mobile
 * cards below record, same fix.
 */
export function DataTable<T>({
  columns,
  rows,
  getKey,
  empty = "No records.",
  onRowHref,
  selectable = false,
  selectedKeys,
  onToggle,
  onToggleAll,
  bare = false,
  rowClassName,
  spanRow,
  dense = false,
  compact = false,
  gridLines = false,
  paginate = true,
  serverPage,
}: {
  columns: Column<T>[];
  rows: T[];
  getKey: (row: T, index: number) => string;
  empty?: ReactNode;
  /** Optional: makes each row a link target (rendered client-side elsewhere). */
  onRowHref?: (row: T) => string | undefined;
  /** Show a leading checkbox column + header select-all. Requires the handlers below. */
  selectable?: boolean;
  selectedKeys?: Set<string>;
  onToggle?: (key: string) => void;
  onToggleAll?: () => void;
  /**
   * Drop the table's own border/background/radius. Use when nesting inside a
   * `<Card>`, which already draws all three — otherwise the table's `rounded-lg`
   * sits visibly inset inside the Card's `rounded-xl`.
   */
  bare?: boolean;
  /**
   * Extra classes for one row, on BOTH layouts - the desktop `<tr>` and the
   * stacked card beneath it.
   *
   * Added for the muted-inactive rule: a listing that carries its status in the
   * row-actions menu instead of a Status column has no other way to show that a
   * row is switched off (`MasterListShell`). Deliberately a class hook and not a
   * `muted` boolean - the table has no opinion about WHY a row is dimmed, and a
   * named flag here would be a second place the status rule is written down.
   *
   * Applied last so it wins over the hover and selected states above it.
   */
  rowClassName?: (row: T, index: number) => string | undefined;
  /**
   * A ROW THAT SPANS THE TABLE. When this returns a node for a row, that row
   * is rendered as ONE cell across every column (and as a heading card on
   * mobile) instead of through `columns` — a group line standing over the
   * rows beneath it.
   *
   * Added for Orders ▸ Order Amendments (user 2026-09-22): the register is
   * entries, but its subject is the ORDER, and saying the order once as a
   * line above its entries is what let the screen drop the "orders that can
   * be amended" strip that repeated every RE No and customer above the table.
   * The caller keeps the rows in one array (`[order, entry, entry, order, …]`
   * as a union type), so pagination, keys and `rowClassName` all still see
   * one flat list, and a group line pages together with the rows under it.
   */
  spanRow?: (row: T, index: number) => ReactNode | null | undefined;
  /**
   * TIGHT ROWS (operator, 2026-09-15, Orders ▸ Advised Items: "compact,
   * tighten properly"). `px-2 py-1` on every header and cell instead of
   * `px-3 py-2`, and the table drops to `text-xs`, so a row is ~26px instead
   * of ~37px. A PROP ON THE PRIMITIVE, deliberately — the alternative was a
   * `[&_td]:!py-1` override on one screen, which is the per-screen patch
   * AGENTS.md's "header row" section names as the bug `--check
   * text-size-noop` exists to catch, one property along. Opt-in: the default
   * density is unchanged for every other listing.
   *
   * `dense="spacing"` takes the padding and NOT the type (user 2026-10-26,
   * CAD Queue: "compacted pannu … scroll bar vendam"): the width a listing
   * needs comes from its gutters, and "compact" here means spacing — the
   * text stays `text-sm` and controls keep their size.
   */
  dense?: boolean | "spacing";
  /**
   * HIGH-DENSITY ENTERPRISE LIST (Garment Orders, 2026-09-21). Keeps the
   * default `px-3 py-2` rhythm but drops the body to `text-xs`, the header to
   * `text-[10px]` on a `bg-slate-50` band, and the row rule to a hairline
   * `border-slate-100` with a `hover:bg-slate-50/80` wash. The slate values are
   * the LIGHT-mode look only: every one carries a `dark:` fallback to the
   * theme token it replaces, or a dark-mode operator gets a white header band
   * under muted grey text. Opt-in, and `dense` wins if both are passed.
   */
  compact?: boolean;
  /**
   * VERTICAL RULES BETWEEN THE COLUMNS (client 2026-09-26, Stock Units: "table
   * aa pottu kudu vertical line pottu" — draw it as a TABLE, with vertical
   * lines). A 1px rule on the right of every header and cell but the last, so
   * the grid closes against the frame's own border instead of doubling it.
   * The same colour as the row rules of whichever density is on, so the two
   * directions read as one grid. Opt-in; every other listing keeps its open,
   * row-rules-only look. A PROP, not a `[&_td]:border-r` at the call site — the
   * per-screen patch this file's `dense` note already refuses.
   */
  gridLines?: boolean;
  /**
   * `false` for a table that is PART OF A DOCUMENT rather than a listing of
   * them: a PO's lines, a GRN's lines, the T&A milestone grid, a report's
   * print area. Those are read whole — a 15-line GRN shown as 10 + Next is a
   * document with lines hidden. The line is the one `created-columns.tsx`
   * already draws by path: `[id]` routes, tab panels and report views are
   * documents; everything else lists them. A screen that slices its own rows
   * (`MasterListShell`, `SimpleMasterScreen`) also passes `false` — it owns
   * its pager, and this one would only ever see a single page anyway.
   */
  paginate?: boolean;
  /**
   * THE SERVER ALREADY PAGED THESE ROWS (Sample Entry, user 2026-11-27: "if the
   * page having 10000 records it should load lightly"). `rows` is then ONE page,
   * fetched with `.range()`, and this says which page of how many — the frame
   * shows them all, draws the same footer pager from these figures, and hands
   * Prev / Next / Rows back to the screen, which navigates. Client components
   * only (it carries callbacks). Without it, a list is sliced in the browser as
   * before.
   */
  serverPage?: ServerPage;
}) {
  const align = { left: "text-left", right: "text-right", center: "text-center" };
  /* One padding token for th and td both, so the header can never sit on a
     different rhythm from the rows beneath it. */
  const smallType = dense === true;
  const pad = smallType ? "px-2 py-1" : dense ? "px-2 py-2" : "px-3 py-2";
  /* THE HEADER BREATHES (user 2026-10-16, screenshot 3564: the header "look
     too sticked" — its words sat on the card's top edge). The same SIDE
     padding as the cells, so a column label still starts where its values
     start; only the band is taller, 4px above and below. */
  const headPad = dense ? "px-2 py-2" : "px-3 py-3";
  const tight = compact && !dense;
  /* The column rule for `gridLines`, on th AND td so the lines run unbroken
     from the header band to the last row. */
  const vRule = gridLines
    ? cn(
        "border-r last:border-r-0",
        tight ? "border-slate-200 dark:border-border" : "border-border",
      )
    : undefined;
  const selected = selectedKeys ?? new Set<string>();
  const allSelected = rows.length > 0 && rows.every((r, i) => selected.has(getKey(r, i)));

  /* THE ROW ACTIONS STAY IN VIEW (Clean Modern, user 2026-10-16: "wide tables:
     allow horizontal scrolling when needed without clipping important row
     actions"). The action cluster is the column with a BLANK header (LAYOUT.md
     §6a — the same test the phone card uses below), and when it is the LAST
     column it is pinned to the right edge of the scroll region. A table that
     fits sees no difference; a wide one scrolls its fields underneath while the
     pencil and bin stay put — the fix Sample Entry hand-rolled on 10-09 by
     hiding two columns, made once here.

     A pinned cell needs an OPAQUE background or the scrolled cells show through
     it, so it cannot borrow the row's translucent hover / selected wash. It
     paints the same colour mixed onto `--surface` instead, which is what the
     translucent wash looks like over a white row — both themes, every preset. */
  const last = columns.length - 1;
  const pinActions = last >= 0 && !columns.at(last)?.header;
  /* ONLY THE ICONS ARE OPAQUE, NOT THE WHOLE PINNED CELL (user 2026-11-26, screenshot
     102800: Status read "Act" on Staff). The actions column keeps its fixed width (room
     for the delete-confirm strip, so a click never reflows the table) — but two icons use
     ~100px of its 160, and an opaque cell painted the other 60 over whatever column sat
     beneath it. The cell is now see-through and the CLUSTER carries the background, so a
     column under the pinned edge shows wherever there is no icon on top of it. */
  const pinCell = (i: number) =>
    pinActions && i === last ? "pointer-events-none sticky right-0 z-[1]" : undefined;
  const pinFill =
    "bg-surface group-hover/row:bg-[color-mix(in_srgb,var(--surface-muted)_60%,var(--surface))] group-data-[selected=true]/row:bg-[color-mix(in_srgb,var(--primary)_5%,var(--surface))]";

  // The card's chrome only — `DataTableFrame` owns the scroll region inside it.
  const wrapperClassName = cn(!bare && "rounded-control border border-border bg-surface");
  /* `hidden md:table`, with the stacked cards below taking over — see the
     note above that block. Desktop is unchanged: `md:table` restores the
     element's own default display. */
  const tableClassName = cn("hidden w-full md:table", smallType || tight ? "text-xs" : "text-sm");

  const head = (
    <thead>
      <tr
        // SOFT BLUE HEADER (user 2026-10-16: #EAF4FB band, #24465E ink, #C8DCE9
        // rule; body stays white). Replaces 10-15's white header. Every density
        // takes it — `compact` keeps only its smaller type. The colours are the
        // `--table-head-*` tokens in globals.css, so dark mode has its own.
        className="border-b border-[var(--table-head-border)] bg-[var(--table-head-bg)]"
      >
        {selectable && (
          <th className={cn("w-10", headPad)}>
            <input
              type="checkbox"
              className="h-4 w-4 cursor-pointer"
              checked={allSelected}
              onChange={() => onToggleAll?.()}
              aria-label="Select all rows"
            />
          </th>
        )}
        {columns.map((c, i) => (
          <th
            key={i}
            className={cn(
              // BOLD, NOT SEMIBOLD (operator request, 2026-09-04: "globally
              // make the each table title label as bold") — the same move
              // `child-grid.tsx`'s `GRID_HEADER_TEXT` makes, so a
              // `ChildGrid` row and a `DataTable` header read the same
              // weight. `uppercase tracking-[0.06em]` (client 2026-09-07,
              // Archivo weight spec: table headers are "hierarchy through
              // case and spacing, not just weight" — the same reasoning
              // that keeps this bold at 12px rather than clotting).
              headPad,
              vRule,
              /* A HEADER WRAPS BEFORE THE TABLE SCROLLS (user 2026-11-26, screenshots
                 102800 / 103328: "GROSS (STATUTORY)", "MONTHLY SALARY" made Staff and
                 Pay Setup a few dozen px too wide, so Status / Created User slid under
                 the pinned actions). Rows stay one line (2026-10-01, below); only the
                 HEADER may break, between words, and only when the table would
                 otherwise overflow — a table that fits looks exactly as before. */
              "whitespace-normal break-normal",
              tight
                ? "text-[10px] font-bold uppercase tracking-wider text-[var(--table-head-fg)]"
                : "text-xs font-bold uppercase tracking-[0.06em] text-[var(--table-head-fg)]",
              align[c.align ?? "left"],
              pinActions && i === last && "sticky right-0 z-[2]",
              c.className,
            )}
          >
            {c.header}
          </th>
        ))}
      </tr>
    </thead>
  );

  const emptyRow = (
    <tr>
      <td
        colSpan={columns.length + (selectable ? 1 : 0)}
        className="px-3 py-8 text-center text-sm text-muted-foreground"
      >
        {empty}
      </td>
    </tr>
  );

  const span = columns.length + (selectable ? 1 : 0);
  const trs = rows.map((row, ri) => {
    const href = onRowHref?.(row);
    const key = getKey(row, ri);
    const spanned = spanRow?.(row, ri);
    if (spanned != null) {
      return (
        <tr
          key={key}
          className={cn(
            "border-b border-border bg-surface-muted/50 last:border-0",
            rowClassName?.(row, ri),
          )}
        >
          <td colSpan={span} className={cn(pad, "align-middle")}>
            {spanned}
          </td>
        </tr>
      );
    }
    return (
      <tr
        key={key}
        className={cn(
          "group/row",
          tight
            ? "border-b border-slate-100 transition-colors last:border-0 hover:bg-slate-50/80 dark:border-border dark:hover:bg-surface-muted/60"
            // CLEAN MODERN (user 2026-10-16): a SUBTLE row rule — the border
            // token at 60%, so it follows dark mode and every preset — under
            // the header's firm `--border-strong`. The header line says
            // "header"; the row lines only separate. Hover is the same gentle
            // wash it was.
            : "border-b border-border/60 transition-colors last:border-0 hover:bg-surface-muted/60",
          href && "cursor-pointer",
          selected.has(key) && "bg-primary/5",
          rowClassName?.(row, ri),
        )}
        data-href={href}
        data-selected={selected.has(key) || undefined}
      >
        {selectable && (
          <td className={cn("w-10 align-middle", pad)}>
            <input
              type="checkbox"
              className="h-4 w-4 cursor-pointer"
              checked={selected.has(key)}
              onChange={() => onToggle?.(key)}
              aria-label="Select row"
            />
          </td>
        )}
        {columns.map((c, ci) => (
          <td
            key={ci}
            className={cn(
              pad,
              vRule,
              /* ONE LINE PER ROW AT ANY ZOOM (user 2026-10-01). Zooming in
                 narrows the page in CSS pixels; with wrapping cells the rows
                 re-flowed — "HO/RE/26-" over "27/0001", a customer over three
                 lines — so the list changed shape instead of just growing.
                 The wrapper already scrolls sideways (`overflow-x-auto`), so
                 a narrow window now scrolls rather than reflows. A column of
                 genuinely long prose opts back in with `whitespace-normal`
                 in its `className` (applied after this, so it wins). */
              "whitespace-nowrap align-middle",
              align[c.align ?? "left"],
              // A right-aligned column is a figure column (this file's own
              // contract, above) — equal-width digits so they line up down
              // the column whether or not the cell remembered `tabular-nums`.
              c.align === "right" && "tabular-nums",
              pinCell(ci),
              c.className,
            )}
          >
            {pinActions && ci === last ? (
              <span className={cn("pointer-events-auto inline-flex rounded-l-md pl-1", pinFill)}>{c.cell(row)}</span>
            ) : (
              c.cell(row)
            )}
          </td>
        ))}
      </tr>
    );
  });

  /*
   * THE SAME ROWS AS STACKED CARDS BELOW `md`, because a table on a phone
   * is a table the operator drags sideways to read. Style's list put
   * Serial No / Style / Customer / Season into ~330px and Season was
   * already off-screen (client 2026-08-27); every column after it was
   * reachable only by scrolling, with the identifier scrolled out of sight
   * by the time you got there.
   *
   * IT BELONGS HERE AND NOT ON THE SCREEN. `MasterListShell` has paired a
   * desktop table with a `MobileCardList` for a while, but a screen
   * reaching for a bare `<DataTable>` got nothing — and 209 files use this
   * component. That is the remainder a per-screen fix always leaves, so
   * the fallback goes in the primitive and every one of them is correct
   * without being edited.
   *
   * IT CANNOT DOUBLE UP WITH `MobileCardList`. That shell renders its
   * table inside `hidden … md:block` (master-list-shell.tsx), so this
   * block is inside an already-hidden container there and never paints.
   * A shell screen keeps its curated card — title, subtitle, pill,
   * row actions — and this is only the fallback for everyone else.
   *
   * Label-left / value-right rather than the label-above-control stacking
   * `ChildGrid` uses in cards mode: these cells are READ, not typed, so a
   * pair costs one line where stacking costs two, and a six-column row
   * becomes six lines instead of twelve.
   *
   * The divider is `border-t-2 border-border-strong`, the same two-pixel
   * rule `child-grid.tsx` draws between records and for the same reason —
   * at 1px in `--border` it reads as one more field edge rather than as
   * the start of a new record. It is `:not(:first-child)` rather than
   * `ri > 0` since the frame pages these: the first card of page 2 is not
   * index 0, and must not open with a rule either.
   *
   * A column with a BLANK header is the row-action cluster (LAYOUT.md
   * §6a): it gets no label, and sits at the foot of the card where its
   * `<th>` sits at the end of the row.
   *
   * Nothing here is `truncate`, deliberately — a value that needs the room
   * wraps onto a second line. The §14 exemption that lets a table cell cut
   * a value off is paid for by the table scrolling, and this does not
   * scroll, so a `…` here would be the dead end §14 forbids.
   */
  const emptyCard = (
    <div className="px-3 py-8 text-center text-sm text-muted-foreground">{empty}</div>
  );

  const footCols = columns.filter((c) => c.header && CARD_FOOT_HEADERS.has(c.header));
  const actionCols = columns.filter((c) => !c.header);
  const mediaCols = columns.filter((c) => c.header && CARD_MEDIA_HEADERS.has(c.header));

  const cards = rows.map((row, ri) => {
    const key = getKey(row, ri);
    const href = onRowHref?.(row);
    const spanned = spanRow?.(row, ri);
    if (spanned != null) {
      return (
        <div
          key={key}
          className={cn(
            "bg-surface-muted/50 px-3 py-2",
            "[&:not(:first-child)]:border-t-2 [&:not(:first-child)]:border-border-strong",
            rowClassName?.(row, ri),
          )}
        >
          {spanned}
        </div>
      );
    }
    return (
      <div
        key={key}
        data-href={href}
        className={cn(
          // `flow-root` holds a floated thumbnail inside its own card.
          "flow-root space-y-1.5 px-3 py-3",
          "[&:not(:first-child)]:border-t-2 [&:not(:first-child)]:border-border-strong",
          selected.has(key) && "bg-primary/5",
          rowClassName?.(row, ri),
        )}
      >
        {selectable && (
          <label className="flex items-center gap-2 pb-1 text-xs text-muted-foreground">
            <input
              type="checkbox"
              className="h-4 w-4 cursor-pointer"
              checked={selected.has(key)}
              onChange={() => onToggle?.(key)}
              aria-label="Select row"
            />
            Select
          </label>
        )}
        {mediaCols.map((c, i) => (
          <div key={`m${i}`} className="float-right mb-1 ml-3">
            {c.cell(row)}
          </div>
        ))}
        {columns.map((c, ci) =>
          c.header && !CARD_FOOT_HEADERS.has(c.header) && !CARD_MEDIA_HEADERS.has(c.header) ? (
            <div
              key={ci}
              className="flex items-baseline justify-between gap-3"
            >
              <span className="shrink-0 text-xs text-muted-foreground">
                {c.header}
              </span>
              <span className="min-w-0 text-right text-sm">
                {c.cell(row)}
              </span>
            </div>
          ) : null,
        )}
        {/* THE FOOT: who made it and when, then the row's actions, on ONE line
            (user 2026-10-03, phone audit — Order Entry's card spent three lines
            on "Created Date", "Created User" and a lone row of icons). The
            created pair is the muted one-liner AGENTS.md "Created Date /
            Created User" already names for a mobile card; its cells are the
            same `createdColumns` cells the desktop table draws, so the uuid
            guard still applies. */}
        {(footCols.length > 0 || actionCols.length > 0) && (
          <div className="clear-both flex items-center justify-between gap-3 pt-1">
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground">
              {footCols.map((c, i) => (
                <span key={i} className="inline-flex items-baseline gap-1.5">
                  {i > 0 && <span aria-hidden>·</span>}
                  {c.cell(row)}
                </span>
              ))}
            </span>
            {actionCols.map((c, i) => (
              <div key={i} className="flex shrink-0 justify-end">
                {c.cell(row)}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  });

  return (
    <DataTableFrame
      paginate={paginate}
      serverPage={serverPage}
      bare={bare}
      wrapperClassName={wrapperClassName}
      tableClassName={tableClassName}
      head={head}
      rows={trs}
      cards={cards}
      emptyRow={emptyRow}
      emptyCard={emptyCard}
      density={smallType || tight ? "compact" : undefined}
    />
  );
}
