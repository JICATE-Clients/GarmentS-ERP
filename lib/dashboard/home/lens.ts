import type { DashboardCaps } from "../types";

/**
 * THE HOME VIEWS (plan v3, https://claude.ai/artifact/PgX7kg5HJTRyDJhCTqSsiu, user
 * 2026-11-20: "build it in realtime"). One dashboard, read four ways: the MD, a
 * merchandiser, the purchase desk and the store each start the day with different
 * questions, so each view orders its own cards, fills its own "Needs you" strip and
 * picks its own five tiles. Client-safe — the switch and the page both read it.
 *
 * WHY A VIEW AND NOT THE ROLE. The roles table holds ALL / HR / PULSE / Super Admin
 * (2026-11-20) — no MD, Merchandiser, Purchase or Stores role exists to read. So the
 * default view is derived from what the person may OPEN (`defaultLens`), and the
 * switch on the page lets anyone pick another; the choice is remembered in a cookie.
 * The switch never widens access: every card still reads through the viewer's own
 * session, so a view whose cards the person cannot open shows those cards as
 * "no access" rather than someone else's figures.
 */

export type Lens = "md" | "mer" | "pur" | "sto";

export const LENSES: Lens[] = ["md", "mer", "pur", "sto"];

export const LENS_LABEL: Record<Lens, string> = {
  md: "MD",
  mer: "Merchandiser",
  pur: "Purchase",
  sto: "Stores",
};

/** What the header says under the greeting, per view. */
export const LENS_SCOPE: Record<Lens, string> = {
  md: "The whole business",
  mer: "Your orders",
  pur: "Purchase",
  sto: "Stores",
};

export const LENS_COOKIE = "raagam-home-lens";

export type CardKey =
  | "trend"
  | "budget"
  | "cash"
  | "risk"
  | "approvals"
  | "pipeline"
  | "ship"
  | "ready"
  | "tasks"
  | "suppliers"
  | "activity"
  | "stock"
  | "inbound";

/**
 * Each view's cards, in reading order. A WIDE card takes two of the grid's three
 * columns; the rest take one. The order is chosen so every row of three fills.
 *
 * "Units side by side" from the plan is NOT here: every figure is scoped to the
 * topbar unit by RLS (AGENTS.md "Locations"), so another unit's numbers cannot be
 * read from this session — it needs a SECURITY DEFINER reader first.
 */
export const LENS_CARDS: Record<Lens, CardKey[]> = {
  md: ["trend", "approvals", "risk", "budget", "cash", "pipeline", "ship", "suppliers"],
  mer: ["risk", "ready", "ship", "pipeline", "tasks", "approvals", "activity"],
  pur: ["ready", "budget", "inbound", "suppliers", "trend", "tasks"],
  sto: ["stock", "inbound", "tasks", "ready", "activity"],
};

export const WIDE_CARDS = new Set<CardKey>(["trend", "inbound", "ready"]);

export function parseLens(v: string | null | undefined): Lens | null {
  return v && (LENSES as string[]).includes(v) ? (v as Lens) : null;
}

/**
 * The view a person opens on when they have not picked one. Admin first (they see
 * everything and approve most), then by the module they work in.
 */
export function defaultLens(caps: DashboardCaps): Lens {
  if (caps.systemAdmin) return "md";
  if (caps.orders) return "mer";
  if (caps.materials) return "pur";
  if (caps.stores) return "sto";
  return "md";
}
