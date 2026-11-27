"use client";

import { useState, type ReactNode, type RefObject } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DateRangeFilter } from "@/components/ui/date-range-filter";
import { cn } from "@/lib/utils";

/**
 * Compact filter toolbar for every list screen — masters, assign grids and the
 * registers under `app/(app)`. The search box stays visible; the filter
 * <Select>s (passed as children) collapse behind a "Filters" button with an
 * active-count badge, and lay out in a tidy responsive grid when expanded —
 * instead of each dropdown spanning the full page width.
 *
 * It lived in `components/masters/` while masters were its only caller. It sits
 * here now because the registers import it too, and because the thing it
 * renders (`components/ui/date-range-filter.tsx`) was always here.
 *
 * `dateFilter` adds the shared Created Date facet as the LAST cell of that
 * grid — one cell that widens to `col-span-3` while a custom range is open, so
 * its dropdown and two date boxes stay on a single row instead of being split
 * across two by auto-placement (see date-range-filter.tsx).
 * It is rendered here rather than passed in as a child so every list in
 * the app words it, orders it and lays it out identically — the same reason the
 * Status facet lives inside `MasterListShell` — and so a screen with no other
 * facet still gets the "Filters" button. Wire it from `useMasterFilter`'s
 * `dateFilter` bundle; it hides itself when the rows carry no `created_at`.
 */
export function FilterBar({
  search,
  onSearch,
  searchPlaceholder = "Search…",
  children,
  activeCount = 0,
  onReset,
  right,
  leading,
  trailing,
  panel,
  searchRef,
  dateFilter,
  searchWide = false,
}: {
  search: string;
  onSearch: (v: string) => void;
  searchPlaceholder?: string;
  /** The filter <Select> controls, laid out in a responsive grid when open. */
  children?: ReactNode;
  /**
   * The Created Date facet — `useMasterFilter`'s `dateFilter` bundle, optionally
   * with a different `label`/`id`. Omit only where the rows have no creation
   * date at all; `enabled: false` (which the bundle sets itself) hides it.
   */
  dateFilter?: {
    value: string;
    onChange: (v: string) => void;
    enabled?: boolean;
    label?: string;
    id?: string;
  };
  /** Number of filters currently applied — shown as a badge on the button. */
  activeCount?: number;
  onReset?: () => void;
  /** Accepted and NOT rendered since 2026-10-16 — see the note in the body.
   *  Was right-aligned status text (e.g. "3 of 12 · 0 missing"). */
  right?: ReactNode;
  /** A compact control at the FRONT of the row, before the search box — e.g. a
   *  segmented status switch. Opt-in; every screen that passes nothing is
   *  unchanged. */
  leading?: ReactNode;
  /** A compact control at the END of the row, after Filters / Reset — the
   *  Card View / List View switch (`ViewToggle`). Opt-in. */
  trailing?: ReactNode;
  /** A whole panel drawn INSTEAD of the default facet grid when Filters is
   *  open — for a screen whose filters need their own layout (Material BOM's
   *  grouped drawer). Opt-in; unmounted while closed, so it restarts from its
   *  props each time it opens. */
  panel?: ReactNode;
  /** Ref to the search input, so a parent can focus it (Ctrl+F shortcut). */
  searchRef?: RefObject<HTMLInputElement | null>;
  /** The search takes the whole row instead of stopping at 16rem — inside a
   *  `ListBand` card, where the row holds only search and Filters. */
  searchWide?: boolean;
}) {
  void right; // not rendered — see "NO COUNT ABOVE THE TABLE" below
  const [open, setOpen] = useState(false);
  const showDate = !!dateFilter && dateFilter.enabled !== false;
  const hasFilters = !!children || showDate || !!panel;

  return (
    // `data-beside-header`: the one box allowed to rise beside PageHeader's
    // floated buttons — everything else clears them (globals.css, 2026-11-11).
    <div className="space-y-2" data-beside-header="">
      <div className="flex flex-wrap items-center gap-2">
        {leading}
        <Input
          uppercase
          ref={searchRef}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder={searchPlaceholder}
          /* Phone: the search takes what the Filters icon leaves on ITS line
             (user 2026-10-03, phone audit) — it was `w-full`, which pushed
             Filters onto a row of its own above every list.
             THE SEARCH GIVES WAY FIRST (user 2026-10-17, screenshot 3612, "globally"):
             it was a fixed 16rem from `sm` up, so on a row also holding the status
             tabs, Filters, the view toggle and the floated header actions, the LAST
             control wrapped onto a line of its own. Now it grows to 16rem when there
             is room and shrinks to 9rem before anything is pushed off the row. */
          className={cn("h-9 min-w-36 flex-1 text-base md:text-sm", !searchWide && "sm:max-w-64")}
        />

        {hasFilters && (
          /* `size="md"` (h-9), matching the search Input beside it and the
             screen's Add button — LAYOUT.md §10 "The header row". This was
             `size="sm" className="h-9"` for a while: the height was right and
             nothing else was, so the button kept `sm`'s 12px text and 6px icon
             gap. A call site patching one property of a control's size is the
             shape --check text-size-noop exists to catch; --check toolbar-size
             catches this one.

             A plain block comment, not a braced JSX one: inside `cond && ( … )`
             the braces open a second expression beside the element, which is a
             parse error. */
          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label="Filters"
            className="max-sm:px-2.5"
          >
            <SlidersHorizontal />
            <span className="max-sm:sr-only">Filters</span>
            {activeCount > 0 && (
              <span className="ml-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                {activeCount}
              </span>
            )}
          </Button>
        )}

        {activeCount > 0 && onReset && (
          <button
            type="button"
            onClick={onReset}
            className="inline-flex h-9 items-center gap-1 px-2 text-sm font-medium text-primary hover:underline"
          >
            <X className="h-3.5 w-3.5" />
            Reset
          </button>
        )}

        {trailing}

        {/* NO COUNT ABOVE THE TABLE, ON ANY LISTING (user 2026-10-16: "12 of
            12 Updated … top of the screen table, remove it globally"). Every
            one of the 28 callers passes a "shown of total" string here, some
            with the quick-filter word or a summary appended — and the pager
            under the table already says "1–10 of 12", while the status switch
            beside the search box already carries each word's count. So the
            line was the third copy of one number.
            Removed HERE, once, rather than at 28 call sites, the same way
            PageHeader dropped its visible title: `right` is still accepted and
            ignored, so no screen has to change and putting it back is this one
            line. */}
      </div>

      {hasFilters && open && panel}
      {hasFilters && open && !panel && (
        <div className="grid grid-cols-1 gap-2 rounded-md border border-border bg-surface-muted/40 p-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {children}
          {/* Last, so adding it never reshuffles the facets a screen already had. */}
          {showDate && (
            <DateRangeFilter
              id={dateFilter!.id}
              label={dateFilter!.label}
              value={dateFilter!.value}
              onChange={dateFilter!.onChange}
            />
          )}
        </div>
      )}
    </div>
  );
}
