import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Ask GarmentS — the ten READ-ONLY lookups behind the agent's tools (Phase A 2026-12-02;
 * orders across units 2026-12-03, 5007).
 *
 * THREE RULES, each the reason something here looks the way it does:
 *
 * 1. THE CALLER'S CLIENT, NEVER THE SERVICE ROLE. Every function takes the Supabase
 *    client it must use, and the route hands in the logged-in user's session client
 *    (`createClient()`), so the database decides what the agent can see. Plain reads
 *    go through RLS; the order tools call 5007's `ask_*` functions, which read every
 *    unit the caller is ALLOCATED to (not only the one in the topbar) and refuse any
 *    other. Nothing in this file imports `createAdminClient`;
 *    `scripts/check-ask-tools.mts` asserts that by reading this file.
 * 2. READ ONLY. No insert / update / delete / rpc that writes. The rpcs are 5007's
 *    `ask_*` reads and `approval_my_queue`, a read the approvals inbox already makes.
 * 3. SMALL, BOUNDED ANSWERS. Every read has a `.limit()` (AGENTS.md "A whole-table read
 *    stops at 1000 rows" — and a model reading 1000 rows is a bill, not an answer), and
 *    names are resolved with a second `.in()` read instead of a PostgREST embed, so the
 *    "second FK breaks every embed" trap (PGRST201) cannot reach a tool.
 *
 * A failed query is an ERROR, not an empty list (AGENTS.md): it throws `LookupError`,
 * and the tool turns that into a tool result the model must report, never "no orders".
 */

export type Db = SupabaseClient;

export class LookupError extends Error {
  constructor(what: string, detail: string, readonly code?: string) {
    super(`${what}: ${detail}`);
    this.name = "LookupError";
  }
}

const MAX_ROWS = 25;
const clampLimit = (n: number | undefined, dflt = 10) => Math.max(1, Math.min(MAX_ROWS, Math.trunc(n ?? dflt)));

/** Today in IST as YYYY-MM-DD — compared against `date` columns, so ISO on purpose (AGENTS.md "Dates"). */
export function todayIst(now: Date = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
}

/**
 * A user's words go into a PostgREST `.or()` filter string, where `,` `(` `)` and `*`
 * are syntax. Keep only what a code, PO number or name is made of; anything else is a
 * space. Returns null when nothing searchable is left.
 */
export function searchTerm(raw: string | undefined | null): string | null {
  const t = (raw ?? "").replace(/[^\p{L}\p{N} ./_-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return t.length ? t : null;
}

function fail(what: string, error: { message: string; code?: string } | null): never {
  throw new LookupError(what, error?.message ?? "unknown error", error?.code);
}

/** True when the error means "this table is not in the database" (a migration not applied yet). */
export function isMissingTable(code: string | undefined): boolean {
  return code === "PGRST205" || code === "42P01";
}

async function namesById(db: Db, table: string, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  if (!uniq.length) return new Map();
  const { data, error } = await db.from(table).select("id, name").in("id", uniq).limit(uniq.length);
  if (error) fail(`names from ${table}`, error);
  return new Map((data ?? []).map((r: { id: string; name: string }) => [r.id, r.name]));
}

// ── 1–4. ORDERS, across the caller's units (5007) ───────────────────────────
// The order tools call the ask_* functions through the caller's own session client.
// An order's RLS admits only the unit in the topbar switcher, so a plain select could
// never answer "how many orders in Unit 2?" from Head Office. The functions read every
// unit the caller is ALLOCATED to, refuse a unit they are not with a sentence (42501),
// require orders:view, and return totals and short lists only (5007's header).
// RE No = sales_orders.order_number, never the GOA- code; status comes from both tables.

/** Unit codes or names as typed ("U2", "Unit 2"); blanks dropped, null = the caller's units. */
export function unitList(units: string[] | undefined | null): string[] | null {
  const kept = (units ?? []).map((u) => searchTerm(u)).filter((u): u is string => !!u).slice(0, 10);
  return kept.length ? kept : null;
}

/** The words a status filter may use, as the operator says them. */
export const ORDER_STATUSES = ["draft", "open", "approved", "amending", "in production", "shipped", "closed", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

async function ask<T>(db: Db, what: string, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) fail(what, error);
  return data as T;
}

export type OrderHit = {
  re_no: string | null;
  buyer_po: string | null;
  customer: string | null;
  unit: string | null;
  status: OrderStatus;
  order_date: string | null;
  delivery_date: string | null;
  pieces: number;
  gross_value: number | null;
  currency: string | null;
  season: string | null;
};

export function findOrders(
  db: Db,
  args: { units?: string[]; query?: string; status?: OrderStatus; delivery_from?: string; delivery_to?: string; limit?: number },
): Promise<{ total: number; shown: number; orders: OrderHit[] }> {
  return ask(db, "order search", "ask_find_orders", {
    p_units: unitList(args.units),
    p_query: searchTerm(args.query),
    p_status: args.status ?? null,
    p_delivery_from: args.delivery_from ?? null,
    p_delivery_to: args.delivery_to ?? null,
    p_limit: clampLimit(args.limit),
  });
}

export type OrderDetail = Omit<OrderHit, "pieces"> & {
  total_pieces: number;
  styles: { style_ref: string | null; description: string | null; pieces: number | null; article_no: string | null }[];
  tna: { activity: string | null; target_date: string | null; actual_date: string | null; status: string | null; days_late: number | null }[];
  late_steps: number;
};

/** One order by its RE No (or the buyer's PO No, which is how a draft is found). Null = not found. */
export function getOrder(db: Db, args: { re_no: string }): Promise<OrderDetail | null> {
  const term = searchTerm(args.re_no);
  if (!term) return Promise.resolve(null);
  return ask(db, "order", "ask_get_order", { p_re_no: term });
}

export type OrderCount = {
  total: number;
  pieces: number;
  by_unit: { unit: string; unit_name: string; orders: number; pieces: number }[];
  by_status: Partial<Record<OrderStatus, number>>;
};

export function countOrders(
  db: Db,
  args: { units?: string[]; status?: OrderStatus; delivery_from?: string; delivery_to?: string },
): Promise<OrderCount> {
  return ask(db, "order count", "ask_count_orders", {
    p_units: unitList(args.units),
    p_status: args.status ?? null,
    p_delivery_from: args.delivery_from ?? null,
    p_delivery_to: args.delivery_to ?? null,
  });
}

export type PiecesByMonth = {
  units: string[];
  total_pieces: number;
  months: { month: string; orders: number; pieces: number; by_unit: Record<string, number> }[];
};

/** Pieces due by delivery month — every order (no list cap), drafts and cancelled orders excepted. */
export function piecesByMonth(db: Db, args: { units?: string[]; from_month?: string; months?: number }): Promise<PiecesByMonth> {
  return ask(db, "pieces by month", "ask_pieces_by_month", {
    p_units: unitList(args.units),
    p_from: args.from_month ? `${args.from_month.slice(0, 7)}-01` : null,
    p_months: Math.max(1, Math.min(24, Math.trunc(args.months ?? 6))),
  });
}

export type FreeCapacity = {
  from: string;
  to: string;
  rule: string;
  units: {
    unit: string;
    unit_name: string;
    capacity_entered: boolean;
    pieces_per_day: number | null;
    working_days_per_week: number | null;
    working_days: number | null;
    capacity_pieces: number | null;
    orders_due: number;
    pieces_due: number;
    free_pieces: number | null;
  }[];
};

/** free = pieces/day × working days in the period − pieces due in it. Default period: today → month end. */
export function freeCapacity(db: Db, args: { units?: string[]; from?: string; to?: string }): Promise<FreeCapacity> {
  return ask(db, "free capacity", "ask_free_capacity", {
    p_units: unitList(args.units),
    p_from: args.from ?? null,
    p_to: args.to ?? null,
  });
}

export type LateTaSteps = {
  as_of: string;
  total_steps: number;
  orders: number;
  by_unit: Record<string, number>;
  shown: number;
  steps: {
    re_no: string | null;
    customer: string | null;
    unit: string;
    activity: string | null;
    target_date: string;
    days_late: number;
    step_status: string | null;
    order_status: OrderStatus;
    delivery_date: string | null;
  }[];
};

/** T&A steps past their target with no actual date, across orders, most late first (max 50). */
export function lateTaSteps(db: Db, args: { units?: string[]; limit?: number }): Promise<LateTaSteps> {
  return ask(db, "late T&A steps", "ask_late_ta_steps", {
    p_units: unitList(args.units),
    p_limit: Math.max(1, Math.min(50, Math.trunc(args.limit ?? 50))),
    p_as_of: null,
  });
}

// ── 5. pending_approvals (the caller's own queue) ───────────────────────────
export type PendingApproval = {
  workflow: string;
  step: string;
  document_table: string;
  waiting_hours: number;
  due_at: string | null;
  overdue: boolean;
};

export async function pendingApprovals(db: Db, args: { limit?: number }): Promise<{ items: PendingApproval[]; total: number }> {
  const { data, error } = await db.rpc("approval_my_queue", {
    p_workflow_key: null,
    p_tenant_id: null,
    p_limit: clampLimit(args.limit, 15),
    p_offset: 0,
  });
  if (error) fail("approval queue", error);
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  return {
    total: Number(rows[0]?.total_count ?? 0),
    items: rows.map((r) => ({
      workflow: String(r.workflow_key ?? ""),
      step: String(r.step_label ?? ""),
      document_table: String(r.subject_table ?? ""),
      waiting_hours: Math.round(Number(r.waiting_hours ?? 0)),
      due_at: (r.sla_due_at as string) ?? null,
      // Answered in SQL (AGENTS.md "Overdue is answered in SQL"), never from this clock.
      overdue: r.is_overdue === true,
    })),
  };
}

// ── 6. search_purchase_orders ───────────────────────────────────────────────
export type PoHit = {
  po_no: string | null;
  vendor: string | null;
  order_date: string | null;
  expected_date: string | null;
  status: string | null;
  net_inr: number | null;
  late: boolean;
};

/** A PO still owed is late once its expected date has passed. Closed words never are. */
const PO_DONE = new Set(["closed", "completed", "cancelled", "received", "short_closed", "rejected"]);

export async function searchPurchaseOrders(
  db: Db,
  args: { query?: string; status?: string; late_only?: boolean; limit?: number },
  today = todayIst(),
): Promise<{ purchase_orders: PoHit[]; truncated: boolean }> {
  const limit = clampLimit(args.limit);
  let q = db
    .from("purchase_orders")
    .select("id, code, reference, order_date, expected_date, status, net_inr, master_vendor_id")
    .order("created_at", { ascending: false })
    .limit(limit + 1);
  const term = searchTerm(args.query);
  if (term) {
    const { data: vs, error: vErr } = await db.from("master_vendors").select("id").ilike("name", `%${term}%`).limit(50);
    if (vErr) fail("vendor search", vErr);
    const ids = (vs ?? []).map((v: { id: string }) => v.id);
    const ors = [`code.ilike.%${term}%`, `reference.ilike.%${term}%`];
    if (ids.length) ors.push(`master_vendor_id.in.(${ids.join(",")})`);
    q = q.or(ors.join(","));
  }
  const status = searchTerm(args.status);
  if (status) q = q.ilike("status", status);
  if (args.late_only) q = q.lt("expected_date", today);
  const { data, error } = await q;
  if (error) fail("purchase order search", error);
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  const vendors = await namesById(db, "master_vendors", rows.map((r) => r.master_vendor_id as string | null));
  const mapped = rows.map((r) => {
    const st = (r.status as string) ?? null;
    const exp = (r.expected_date as string) ?? null;
    return {
      po_no: (r.code as string) ?? null,
      vendor: vendors.get(r.master_vendor_id as string) ?? null,
      order_date: (r.order_date as string) ?? null,
      expected_date: exp,
      status: st,
      net_inr: r.net_inr == null ? null : Number(r.net_inr),
      late: !!exp && exp < today && !PO_DONE.has(String(st ?? "").toLowerCase()),
    };
  });
  const kept = args.late_only ? mapped.filter((p) => p.late) : mapped;
  return { truncated: rows.length > limit, purchase_orders: kept.slice(0, limit) };
}

// ── 7. stock_on_hand ────────────────────────────────────────────────────────
export type StockLine = { item_code: string | null; item: string; total_qty: number; by_store: { store: string; qty: number }[] };

export async function stockOnHand(db: Db, args: { item_query: string; limit?: number }): Promise<{ items: StockLine[]; truncated: boolean }> {
  const term = searchTerm(args.item_query);
  if (!term) return { items: [], truncated: false };
  const limit = clampLimit(args.limit);
  const { data: items, error } = await db
    .from("items")
    .select("id, code, name")
    .or(`name.ilike.%${term}%,code.ilike.%${term}%`)
    .order("name")
    .limit(limit + 1);
  if (error) fail("item search", error);
  const found = ((items ?? []) as Array<{ id: string; code: string | null; name: string }>).slice(0, limit);
  if (!found.length) return { items: [], truncated: false };
  const { data: bal, error: bErr } = await db
    .from("stock_balances")
    .select("item_id, store_id, quantity")
    .in("item_id", found.map((i) => i.id))
    .limit(1000);
  if (bErr) fail("stock balances", bErr);
  const balances = (bal ?? []) as Array<{ item_id: string; store_id: string; quantity: number | string }>;
  const stores = await namesById(db, "stores", balances.map((b) => b.store_id));
  return {
    truncated: (items ?? []).length > limit,
    items: found.map((i) => {
      const mine = balances.filter((b) => b.item_id === i.id && Number(b.quantity) !== 0);
      return {
        item_code: i.code,
        item: i.name,
        total_qty: mine.reduce((a, b) => a + Number(b.quantity), 0),
        by_store: mine.map((b) => ({ store: stores.get(b.store_id) ?? "(store)", qty: Number(b.quantity) })),
      };
    }),
  };
}

// ── 8. unit_capacity (+ the arithmetic, so the model never does it) ─────────
// Capacity is PIECES per day (5007): no SAM, so the model never has to ask for one.
export type UnitCapacity = {
  unit: string;
  unit_code: string | null;
  effective_from: string | null;
  pieces_per_day: number | null;
  working_days_per_week: number | null;
  /** Only when a quantity was asked about. */
  working_days_needed: number | null;
};

/** Working days a unit needs for `qty` pieces at `piecesPerDay`, rounded UP to 0.1. Null when it cannot be answered. */
export function daysNeeded(qty: number | undefined, piecesPerDay: number | null | undefined): number | null {
  if (!qty || !piecesPerDay || qty <= 0 || piecesPerDay <= 0) return null;
  return Math.ceil((qty / piecesPerDay) * 10 - 1e-9) / 10;
}

export async function unitCapacity(
  db: Db,
  args: { unit?: string; quantity?: number },
  today = todayIst(),
): Promise<{ available: true; units: UnitCapacity[] } | { available: false; reason: string }> {
  let lq = db.from("locations").select("id, code, name").eq("is_active", true).order("name").limit(50);
  const term = searchTerm(args.unit);
  if (term) lq = lq.or(`name.ilike.%${term}%,code.ilike.%${term}%`);
  const { data: locs, error: lErr } = await lq;
  if (lErr) fail("units", lErr);
  const units = (locs ?? []) as Array<{ id: string; code: string | null; name: string }>;
  if (!units.length) return { available: true, units: [] };

  const { data: caps, error } = await db
    .from("unit_capacity")
    .select("location_id, effective_from, pieces_per_day, working_days_per_week")
    .in("location_id", units.map((u) => u.id))
    .eq("is_active", true)
    .lte("effective_from", today)
    .order("effective_from", { ascending: false })
    .limit(500);
  if (error) {
    if (isMissingTable(error.code)) {
      return { available: false, reason: "Unit capacity is not set up in this database yet (migration 5000 not applied)." };
    }
    fail("unit capacity", error);
  }
  const latest = new Map<string, Record<string, unknown>>();
  for (const c of (caps ?? []) as Array<Record<string, unknown>>) {
    const k = c.location_id as string;
    if (!latest.has(k)) latest.set(k, c); // ordered newest first
  }
  return {
    available: true,
    units: units.map((u) => {
      const c = latest.get(u.id);
      const ppd = c?.pieces_per_day == null ? null : Number(c.pieces_per_day);
      return {
        unit: u.name,
        unit_code: u.code,
        effective_from: (c?.effective_from as string) ?? null,
        pieces_per_day: ppd,
        working_days_per_week: c?.working_days_per_week == null ? null : Number(c.working_days_per_week),
        working_days_needed: daysNeeded(args.quantity, ppd),
      };
    }),
  };
}
