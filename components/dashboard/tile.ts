import type { DashboardTone } from "@/lib/dashboard/types";

/**
 * THE BENTO TILE (user 2026-11-18, screenshot 4250: "the dashboard look much boxed boxed",
 * then "take reference from pinterest" → "yeah like this build more better clean
 * professional"; plan https://claude.ai/artifact/6qVzXupnwjXHCxKj1BdnQs, option A).
 *
 * It replaced the frosted glass (2026-10-28 → 11-03): nine cards each with an edge, a blue
 * shadow and a blur, over three coloured blooms, read as boxes inside boxes. A tile now
 * has NO border and NO shadow — the soft ground behind it (`--dash-canvas`, set on the
 * page's `data-dash="bento"` wrapper) and the gap between tiles separate them, and the big
 * corner says "one object". Lines inside a card (header rule, footer rule) are switched off
 * by that same wrapper, which points `--glass-edge` at transparent — scoped, because the
 * budget ring, BvA and the cost sheet still read the glass tokens.
 *
 * `bg-none` drops the `Card` primitive's `--smoke` image layer, as the glass did.
 */
export const TILE = "rounded-[20px] border-0 bg-surface bg-none shadow-none";

/** A small tile INSIDE a card (mini stats): a quiet fill, never a second frame. */
export const TILE_SOFT = "rounded-[14px] border-0 bg-surface-muted bg-none shadow-none";

/**
 * A TILE'S GROUND CARRIES ITS MEANING — and only where there is one: late is red, due is
 * amber, done is green. A tile whose figure is neutral stays white, so colour keeps saying
 * something (memory: visuals carry meaning). The pre-mixed `*-soft` tokens, not `bg-x/10`,
 * for the same reason `toneSoft` gives in tone.ts.
 */
export const tileTint: Partial<Record<DashboardTone, string>> = {
  success: "bg-success-soft",
  warning: "bg-warning-soft",
  danger: "bg-danger-soft",
  info: "bg-info-soft",
  primary: "bg-primary-soft",
};

/**
 * THE ONE DARK TILE — the order book, the figure the page is about. White type on the
 * brand's deep blue; its own muted line and track are re-pointed so nothing inside reads
 * dark-on-dark. Exactly one per page: two anchors are no anchor.
 */
export const TILE_DEEP =
  "bg-[var(--dash-deep)] text-white [--heading:#ffffff] [--muted-foreground:rgb(255_255_255/0.72)] [--glass-track:rgb(255_255_255/0.18)]";
