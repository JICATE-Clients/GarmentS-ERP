"use client";

import { type ReactNode } from "react";
import { BackLink } from "@/components/ui/back-link";
import { RecordTabTitle } from "@/components/shell/record-tab-title";
import { FilterDrawerLayout } from "@/components/ui/filter-drawer";

/**
 * THE BRAND BAND LIST FRAME (user 2026-11-26, option 2 of ten on the list-header
 * mockups: "option B is too good"). A blue band holds the page's NAME, its status
 * switch and its actions in white; the search, Filters and the table sit on one
 * card that overlaps the band's lower edge.
 *
 * PILOT ON ORDER ENTRY FIRST (user's choice), then rolled out from here. So it is
 * a primitive from day one rather than markup inside the 25k-line screen: the
 * rollout is "swap PageHeader + FilterBar + DataTable for this", per list.
 *
 * NO VISIBLE TITLE. The band showed one on 2026-11-26; the user removed it on
 * 11-27 ("Order Entry no need this word"), so the 2026-10-01 "no heading on any
 * page" rule holds here as it does in PageHeader. The `<h1>` stays, screen-reader
 * only.
 *
 * Colours come from `--primary` (`BAND_CSS` below), so the band
 * follows the colour preset the operator picked from the "T" menu. The buttons and
 * status pills on the band are recoloured THERE, with `!important`, because the
 * skins' button rules out-rank any class a call site could pass (screenshot 4357).
 * So pass plain `<Button variant="outline">` / `<Button>`; nothing per screen.
 */
/**
 * THE BAND'S OWN STYLES, SHIPPED WITH THE COMPONENT (user 2026-11-26, screenshots
 * 4357 / 4358: "fix the color contrast", then "fix it"). They lived in
 * globals.css first, and two things went wrong there in one afternoon:
 *
 * - The skins out-ranked them. The Orders skin's outline rule and the
 *   Pearl/Frost gloss `lib/appearance.ts` injects (`.ty-btn-outline` tripled,
 *   later in source) painted Season Report and Upload Buyer PO near-white with
 *   white text, and the status pills the same. A control ON the band is a hard
 *   override by definition, as `[data-row-open]` is in globals.css, so every
 *   rule here says `!important` once instead of racing each skin.
 * - The dev server stopped recompiling the 4,000-line globals.css while it kept
 *   recompiling this file, so the fix never reached the browser.
 *
 * React 19 hoists a `<style href precedence>` into <head> once, however many
 * bands render, so this costs one stylesheet.
 */
const BAND_CSS = `
[data-list-band-head] {
  /* THE RAIL'S OWN GLASS (user 2026-11-30, artifact "Page Colour Options",
     option B). The band was a dark sweep of --primary beside a rail of a
     fixed pale blue, so the page and the menu were two different colours on
     every theme. Both are now the SAME pale tint mixed from --primary (the
     rail's RAIL_BG in GlobalSidebar.tsx uses this mix), with dark ink drawn
     from the same colour. Mixed into --surface, so dark mode follows. */
  --band-ink: color-mix(in oklab, var(--primary) 62%, var(--foreground));
  --band-edge: color-mix(in oklab, var(--primary) 24%, transparent);
  background: linear-gradient(
    180deg,
    color-mix(in oklab, var(--primary) 9%, var(--surface)),
    color-mix(in oklab, var(--primary) 17%, var(--surface))
  );
  color: var(--band-ink);
  box-shadow: inset 0 -1px 0 var(--band-edge);
}
/* THE CARD'S TOOLBAR, NEUTRAL (same request). On the white card the skin's
   green outline made the search box and Filters the loudest things on screen.
   Here they are quiet grey frames that turn primary on focus, and the empty
   search carries a magnifier — the app shows no hint text (lib/ui/placeholders.ts,
   user 2026-10-15), so the icon is what says "type here to search". */
[data-band-card] [data-beside-header] input {
  border: 1px solid var(--border) !important;
  background-color: var(--surface) !important;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%238a94a3' stroke-width='2' stroke-linecap='round'%3E%3Ccircle cx='11' cy='11' r='7'/%3E%3Cpath d='m20 20-3.5-3.5'/%3E%3C/svg%3E") !important;
  background-repeat: no-repeat !important;
  background-position: 0.75rem center !important;
  background-size: 1rem 1rem !important;
  padding-left: 2.25rem !important;
  box-shadow: none !important;
}
[data-band-card] [data-beside-header] input:hover {
  border-color: var(--border-strong) !important;
}
[data-band-card] [data-beside-header] input:focus-visible,
[data-band-card] [data-beside-header] input:focus {
  border-color: var(--primary) !important;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--primary) 18%, transparent) !important;
  outline: none !important;
}
[data-band-card] [data-beside-header] .ty-btn-outline {
  border: 1px solid var(--border) !important;
  background: var(--surface) !important;
  background-image: none !important;
  color: var(--foreground) !important;
  box-shadow: none !important;
  text-shadow: none !important;
}
[data-band-card] [data-beside-header] .ty-btn-outline:hover {
  background: var(--surface-muted) !important;
  border-color: var(--border-strong) !important;
}
[data-band-card] [data-beside-header] .ty-btn-outline::before,
[data-band-card] [data-beside-header] .ty-btn-outline::after {
  display: none !important;
}
/* Outline buttons: frosted surface on the pale band. */
[data-list-band-head] [data-band-actions] .ty-btn-outline,
[data-list-band-head] [data-band-actions] .ty-btn-ghost {
  background: color-mix(in oklab, var(--surface) 65%, transparent) !important;
  background-image: none !important;
  border: 1px solid var(--band-edge) !important;
  color: var(--band-ink) !important;
  box-shadow: none !important;
  text-shadow: none !important;
}
[data-list-band-head] [data-band-actions] .ty-btn-outline:hover,
[data-list-band-head] [data-band-actions] .ty-btn-ghost:hover {
  background: var(--surface) !important;
}
/* The one solid button is NOT restyled on the band (user 2026-11-30: "the
   button colour, the new entry add etc look flat colour"). On the old dark band
   it had to be white; on the pale band the app's own primary Button — its
   theme fill, gradient and sheen — reads fine, so "+ New …" looks like every
   other main button in the app. */
[data-list-band-head] [data-band-actions] button:not(.ty-btn-solid)::before,
[data-list-band-head] [data-band-actions] button:not(.ty-btn-solid)::after,
[data-list-band-head] [data-segmented] button::before,
[data-list-band-head] [data-segmented] button::after {
  display: none !important;
}
[data-list-band-head] [data-band-actions] button svg {
  color: currentColor !important;
}
/* The status switch on the band: the app's underline tabs (2026-11-30,
   option B), with the band's own ink for the idle words and no rule under the
   row — the band's bottom edge is the rule. */
[data-list-band-head] [data-segmented] {
  border-bottom-color: transparent !important;
  background: none !important;
  box-shadow: none !important;
}
[data-list-band-head] [data-segmented] button[aria-pressed="false"],
[data-list-band-head] [data-segmented] button[aria-selected="false"] {
  color: color-mix(in oklab, var(--band-ink) 80%, transparent) !important;
}
[data-list-band-head] [data-segmented] button:hover {
  color: var(--band-ink) !important;
}
[data-list-band-head] [data-segmented] button svg {
  color: currentColor !important;
}
/* The table's frame joins the toolbar above it: square top, the toolbar's
   own rule standing in for its top border's corners. */
[data-band-card] [data-table-frame] {
  border-top-left-radius: 0 !important;
  border-top-right-radius: 0 !important;
}
[data-band-card] > [data-table-frame]:first-child {
  border-top-left-radius: 0.75rem !important;
  border-top-right-radius: 0.75rem !important;
}
[data-list-band-head] [data-segmented] {
  height: 2rem !important;
}
/* A SLIM SCROLLBAR ON THE TABLE (user 2026-11-27: "the scrollbar width look
   large"). The frame's own scroller drew Windows' full 17px bar with arrow
   buttons, the heaviest line on the card. The same 6px thumb on a clear track
   as the sidebar's \`scrollbar-slim\`; webkit rules only, since Chrome 121+
   ignores them on an element that also sets \`scrollbar-width\`. */
[data-list-band] [data-table-frame] *::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}
[data-list-band] [data-table-frame] *::-webkit-scrollbar-track,
[data-list-band] [data-table-frame] *::-webkit-scrollbar-corner {
  background: transparent;
}
[data-list-band] [data-table-frame] *::-webkit-scrollbar-thumb {
  background-color: color-mix(in srgb, var(--muted-foreground) 40%, transparent);
  border-radius: 9999px;
}
[data-list-band] [data-table-frame] *::-webkit-scrollbar-thumb:hover {
  background-color: color-mix(in srgb, var(--muted-foreground) 70%, transparent);
}
[data-list-band] [data-table-frame] *::-webkit-scrollbar-button {
  display: none;
}
[data-list-band-head] a {
  color: var(--band-ink) !important;
}
[data-list-band-head] a:hover {
  color: var(--primary) !important;
}
`;

/** `raagam-list-band-<hash of BAND_CSS>` — see the note on the <style> below. */
const BAND_CSS_HREF = `raagam-list-band-${[...BAND_CSS].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7).toString(36)}`;

export function ListBand({
  title,
  status,
  actions,
  toolbar,
  children,
  back = true,
}: {
  /** The screen's name — screen-reader `<h1>` and workspace tab only, never shown. */
  title: string;
  /** The status switch (a `ToggleGroup`) — the app's underline tabs, in the band's ink. */
  status?: ReactNode;
  /** Header actions — plain Buttons; outline ones turn frosted, the solid one is the app's main button. */
  actions?: ReactNode;
  /** The search / Filters row at the top of the card. */
  toolbar?: ReactNode;
  /** The table — a plain `DataTable`, NOT `bare`: its frame is the card's lower half. */
  children: ReactNode;
  /** The derived "← Back" above the title (same rule as PageHeader's `back`). */
  back?: boolean;
}) {
  return (
    <section data-list-band="" className="isolate">
      {/* THE HREF CARRIES A HASH OF THE CSS. React keeps the first <style> it
          hoisted under an href and ignores later content under the same one,
          so a fixed href meant an edit to BAND_CSS never reached an open tab
          (user 2026-11-27: the polish pass did not show). */}
      <style href={BAND_CSS_HREF} precedence="high">
        {BAND_CSS}
      </style>
      <RecordTabTitle entry={title} />
      {/* ONE LINE: Back · title · status … actions (user 2026-11-27, screenshot
          4361: "see the top section free space, compact it"). Back above the
          title and the status on a row of its own made the band ~220px for
          three short things; on one line it is ~95px, wrapping only where the
          pane is too narrow to hold them. */}
      <div
        data-list-band-head=""
        data-focus-region="header"
        className="rounded-t-2xl px-4 pb-11 pt-3 sm:px-5"
      >
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div className="flex min-w-0 items-center gap-3">
            {back && <BackLink className="h-7 px-0 text-xs font-medium max-sm:hidden" />}
            {/* NOT SHOWN (user 2026-11-27: "Order Entry no need this word"). The
                band brought the title back on 11-26; the user withdrew it the next
                day, so PageHeader's 2026-10-01 rule holds here too — the sidebar
                row and the workspace tab already name the screen. Kept for
                screen readers, as PageHeader keeps its own. */}
            <h1 className="sr-only">{title}</h1>
          </div>
          {status && <div className="max-w-full overflow-x-auto">{status}</div>}
          {actions && (
            <div data-band-actions="" className="ml-auto flex flex-wrap items-center gap-2 [&_button]:whitespace-nowrap max-sm:w-full max-sm:[&>*]:flex-1">
              {actions}
            </div>
          )}
        </div>
      </div>
      {/* THE CARD IS THE TOOLBAR + THE TABLE'S OWN FRAME, AND NOTHING CLIPS THEM
          (user 2026-11-27, screenshot 4361: "see the bottom gap"). The table's
          frame sizes itself to reach the window's bottom and runs through the
          pane's bottom padding (`useFillHeight`'s `bleed`, a negative margin).
          The first card wrapped it in `overflow-hidden`, which cut that bleed
          off — the pager's Rows / Next were sliced in half with blank pane
          beneath. So the card draws only the toolbar's top and sides, and the
          table keeps its own border (do NOT pass `bare`), squaring its top to
          join the toolbar. */}
      <div
        data-band-card=""
        /* FULL WIDTH, NO SIDE INSET (user 2026-11-27, screenshot 4365: "i can see
           padding between left and right … which is no need"). The card was set
           8–12px in from the band's sides; its edges now run with the band's. */
        className="relative -mt-8 rounded-t-xl shadow-[0_1px_2px_rgb(16_24_38/0.06),0_8px_24px_rgb(16_24_38/0.08)]"
      >
        {/* The Filters panel draws as one slim row here (screenshot 4359). */}
        {toolbar && (
          <div className="rounded-t-xl border-x border-t border-border bg-surface px-3 py-2.5">
            <FilterDrawerLayout value="strip">{toolbar}</FilterDrawerLayout>
          </div>
        )}
        {children}
      </div>
    </section>
  );
}
