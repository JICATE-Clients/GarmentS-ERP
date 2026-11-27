import type { CSSProperties } from "react";

/**
 * How wide a picker's dropdown panel is.
 *
 * ## The list is sized by its OPTIONS, not by the field
 *
 * Both dropdowns used to take the trigger's width — `data-picker.tsx` with a
 * 260px floor, `combobox.tsx` with none at all — and that is the wrong question
 * asked confidently. A field's width is chosen for the value once CHOSEN, and
 * plenty of them are deliberately narrow: Ship Type on Order Entry's Logistic
 * tab is `xs`, two of twelve columns. The list has to show the values the
 * operator is choosing BETWEEN, which is a different and always longer job.
 *
 * At 260px minus padding and the pencil / trash slots, every Incoterm past the
 * twelfth character was cut — `CARRIAGE & INSURANC…` beside
 * `COST, INSURANCE & FR…`, two rows that differ only in the part that had been
 * removed. The list asked for a decision it had clipped the grounds for
 * (client 2026-08-21, screenshot 2437).
 *
 * ## Three numbers, and each is a different promise
 *
 * - **`width: max-content`** reads the longest row actually in the list, so a
 *   list of Incoterms and a list of customer names each get what they need
 *   without anyone maintaining a per-kind width.
 * - **The floor** is the field's own width, never below `PANEL_MIN`. Nothing
 *   gets narrower than it is today, and a panel narrower than the box it hangs
 *   off reads as a rendering fault.
 * - **The ceiling** is the room to the right of the field, capped at
 *   `MAX_LIST_W`. Past that a genuinely long value clips again — and that is
 *   fine, because a row renders through `<Truncated>` and reveals itself on
 *   hover (AGENTS.md, "Truncated values"). Growing without a cap is how a
 *   picker over free text ends up 900px wide and off the screen.
 *
 * ONE declaration, both readers. The numbers lived in `data-picker.tsx` for an
 * afternoon and `combobox.tsx` had its own (absent) opinion; two panels with two
 * widths is the drift this file exists to prevent — the same lesson
 * `created-columns.tsx` records for a table's last two columns.
 *
 * NOT for the Add / Modify FORM `data-picker.tsx` opens in the same portal. Its
 * fields are `w-full`, so `max-content` would hand the form its inputs'
 * intrinsic width and the box would breathe as the operator types. That branch
 * asks for `mode: "form"` and gets a fixed width.
 */

/** Never narrower than the field, and never below this. */
export const PANEL_MIN = 260;

/** How wide a LIST may grow to fit its longest option. See above for why capped. */
export const MAX_LIST_W = 560;

/** Measured off the trigger. `vw` travels with it so the ceiling is not read during render.
 *  `above` (the trigger's top edge) and `vh` let the panel open UPWARD — see `FLIP_BELOW`. */
export type PanelAnchor = { top: number; left: number; width: number; vw: number; above?: number; vh?: number; fit?: boolean };

/**
 * OPENS UPWARD WHEN THERE IS NO ROOM BELOW (user 2026-11-27, screenshot 4366:
 * "the row 30 not while selecting not visible"). Every paged listing pins its
 * pager to the window's bottom edge (data-table-frame.tsx, `useFillHeight`), so
 * the "Rows" picker there opened its list straight off the screen — and the
 * same was true of any picker in the last few rows of a long form.
 *
 * The rule a native <select> follows: below if it fits, otherwise whichever
 * side has more room. "Fits" is this many pixels — a 240px list (`max-h-60`)
 * plus its gap and border, about what a short list needs. Anchored by `bottom`,
 * so the panel grows up from the field whatever its own height turns out to be.
 */
export const FLIP_BELOW = 260;

/**
 * HR'S UNDERLINE FORMS TAKE THE FIELD'S WIDTH (user 2026-11-27: "the drop down open upto
 * right side, make the drop down fit the line"). There a field is drawn as one underline, and
 * a list running past the end of that line reads as detached from it. So inside
 * `[data-field-style="lines"]` (HR only) the panel is exactly the line's width — no 260px
 * floor, no growing to the longest option; a long option WRAPS onto a second line instead.
 * Everywhere else keeps the rule above, unchanged.
 */
export function fitsItsLine(el: Element): boolean {
  return !!el.closest('[data-field-style="lines"]');
}

export function dropdownPanelStyle(
  anchor: PanelAnchor,
  mode: "list" | "form" = "list",
): CSSProperties {
  const min = Math.max(anchor.width, PANEL_MIN);
  const below = anchor.vh != null ? anchor.vh - anchor.top : Infinity;
  const up = anchor.above != null && anchor.vh != null && below < FLIP_BELOW && anchor.above > below;
  const base: CSSProperties = {
    position: "fixed",
    ...(up ? { bottom: anchor.vh! - anchor.above! + 4 } : { top: anchor.top }),
    left: anchor.left,
    zIndex: 150,
  };
  if (mode === "form") return { ...base, width: min };
  if (anchor.fit) return { ...base, width: anchor.width };
  return {
    ...base,
    width: "max-content",
    minWidth: min,
    // `Math.max` and not just `Math.min`: a field close to the right edge has
    // less room than the floor, and a ceiling below the floor would be a panel
    // that overflows anyway AND has stopped growing. Keep today's behaviour
    // there rather than inventing a reflow.
    maxWidth: Math.max(min, Math.min(MAX_LIST_W, anchor.vw - anchor.left - 8)),
  };
}
