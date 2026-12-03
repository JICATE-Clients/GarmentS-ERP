import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { canViewHref } from "@/lib/auth/server";
import { fetchAll } from "@/lib/supabase/fetch-all";
import { loadMyApprovals, loadPurchase, loadStock, type PoFact } from "@/lib/analytics/sources";
import { addDays, daysBetween, startOfWeek, today } from "@/lib/calendar";
import { fmtDate } from "@/lib/format";
import { getActivity } from "../service";
import type { DashboardCaps } from "../types";
import { fmtCompactInr, fmtCompactNumber } from "../format";
import type { ActivityRow, BoardTile, FlowStep, Got, NoPoRow, PeriodDays, RingSlice, StoreRow, TopSupplier, WeekBar } from "./types";

/**
 * HOME (user 2026-12-03, "implement it"; plan
 * https://claude.ai/artifact/X9eKovXUfxyfwFrdkpEZHn, drawn from the user's own design).
 *
 * WHY THESE FIGURES AND NOT THE OLD ONES. The cards this replaced read the T&A ladder, PO
 * delivery dates and vendor-bill due dates. On 2026-12-03 none of the 550 T&A steps was ever
 * marked done, 12 of 13 open POs had delivery date = order date, and no bill had a due date —
 * so the page called nearly every order late. Every figure here comes from something people
 * really enter: the order, its two BOMs, its approval, its POs and the stock.
 *
 * ONE DASHBOARD FOR EVERYONE (same day: "we need to replace the new ui"): it took the place of
 * the MD / Merchandiser / Purchase / Stores views. A person sees the cards they have access to.
 *
 * A FAILED READ IS AN ERROR, NOT AN EMPTY CARD. The unit is RLS's: these reads run as the viewer.
 */

const ACCESS = { ok: false, reason: "access" } as const;
const error = (message: string) => ({ ok: false, reason: "error", message }) as const;

/* ------------------------------------------------------------------ *
 * The order read every order figure shares
 * ------------------------------------------------------------------ */

type BoardOrder = {
  id: string;
  salesOrderId: string | null;
  reNo: string;
  buyer: string;
  /** When the buyer's order came in: PO date, else received date, else entry. */
  orderDate: string;
  deliveryDate: string | null;
  pcs: number;
  /** Not shipped, closed or cancelled. */
  open: boolean;
  /** Budget approved. An order under revision was approved once, so its buying goes on. */
  approved: boolean;
  /** Both BOMs saved. */
  planned: boolean;
};

const boardOrders = cache(async (): Promise<Got<BoardOrder[]>> => {
  if (!(await canViewHref("/orders/garment-orders"))) return ACCESS;
  const sb = await createClient();
  const [docs, fabric, material] = await Promise.all([
    fetchAll((a, b) =>
      sb
        .from("garment_order_amendments")
        .select(
          "id, sales_order_id, code, po_date, received_date, created_at, delivery_date, re_status, " +
            "customer:customers!customer_id(name), so:sales_orders!sales_order_id(order_number, status), " +
            "quantities:garment_order_amendment_quantities(po_qty)",
        )
        .eq("is_draft", false)
        .order("id")
        .range(a, b),
    ),
    fetchAll((a, b) => sb.from("order_fabric_boms").select("garment_order_id").eq("is_draft", false).order("id").range(a, b)),
    fetchAll((a, b) => sb.from("material_bom_amendments").select("garment_order_id").eq("is_draft", false).order("id").range(a, b)),
  ]);
  const err = docs.error ?? fabric.error ?? material.error;
  if (err) return error(err.message);

  type Row = {
    id: string;
    sales_order_id: string | null;
    code: string | null;
    po_date: string | null;
    received_date: string | null;
    created_at: string;
    delivery_date: string | null;
    re_status: string | null;
    customer: { name: string | null } | null;
    so: { order_number: string | null; status: string | null } | null;
    quantities: { po_qty: unknown }[] | null;
  };
  type Bom = { garment_order_id: string | null };
  const ids = (rows: unknown) => new Set((rows as Bom[]).map((r) => r.garment_order_id));
  const hasFabric = ids(fabric.data);
  const hasMaterial = ids(material.data);
  return {
    ok: true,
    data: (docs.data as unknown as Row[])
      .filter((r) => r.so?.status !== "cancelled")
      .map((r) => ({
        id: r.id,
        salesOrderId: r.sales_order_id,
        reNo: r.so?.order_number?.trim() || r.code || "—",
        buyer: r.customer?.name?.trim() || "No buyer",
        orderDate: (r.po_date || r.received_date || r.created_at).slice(0, 10),
        deliveryDate: r.delivery_date,
        pcs: (r.quantities ?? []).reduce((n, q) => n + (Number(q.po_qty) || 0), 0),
        open: r.so?.status !== "shipped" && r.so?.status !== "closed",
        approved: r.re_status === "approved" || r.re_status === "amending",
        planned: hasFabric.has(r.id) && hasMaterial.has(r.id),
      })),
  };
});

/** POs that went to the supplier. A draft or a PO waiting approval has not bought anything. */
const placedPos = cache(async (): Promise<Got<PoFact[]>> => {
  const res = await loadPurchase();
  if (!res.ok) return res.reason === "access" ? ACCESS : error(res.message ?? "Purchase orders could not be read");
  return { ok: true, data: res.data.filter((p) => p.placed) };
});

const boughtFor = (pos: PoFact[]) => new Set(pos.flatMap((p) => p.orderIds));

/* ------------------------------------------------------------------ *
 * No PO placed — shipping within 14 days (or already late), nothing bought
 * ------------------------------------------------------------------ */

const DUE_WITHIN = 14;

const unbought = cache(async (): Promise<Got<BoardOrder[]>> => {
  const [orders, pos] = await Promise.all([boardOrders(), placedPos()]);
  if (!orders.ok) return orders;
  if (!pos.ok) return pos;
  const horizon = addDays(today(), DUE_WITHIN);
  const bought = boughtFor(pos.data);
  return {
    ok: true,
    data: orders.data
      .filter((o) => o.open && o.deliveryDate && o.deliveryDate <= horizon && !bought.has(o.id))
      .sort((a, b) => a.deliveryDate!.localeCompare(b.deliveryDate!)),
  };
});

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/** "HO/RE/26-27/0034" → "RE 0034": the unit and the year are the same on every row here. */
const shortRe = (re: string) => re.match(/\/RE\/[^/]+\/(\d+)$/)?.[1].replace(/^/, "RE ") ?? re;

function ships(date: string, t: string): string {
  const n = daysBetween(t, date);
  return n < 0 ? `${days(-n)} late` : n === 0 ? "Today" : `${days(n)} left`;
}

export async function boardNoPo(): Promise<Got<{ rows: NoPoRow[]; total: number }>> {
  const got = await unbought();
  if (!got.ok) return got;
  const t = today();
  return {
    ok: true,
    data: {
      total: got.data.length,
      rows: got.data.slice(0, 5).map((o) => ({
        key: o.id,
        reNo: shortRe(o.reNo),
        buyer: o.buyer,
        pcs: fmtCompactNumber(o.pcs),
        ships: ships(o.deliveryDate!, t),
        late: o.deliveryDate! < t,
        href: o.salesOrderId ? `/orders/progress?open=${o.salesOrderId}` : "/orders/progress",
      })),
    },
  };
}

/* ------------------------------------------------------------------ *
 * The four tiles
 * ------------------------------------------------------------------ */

/** This period against the same number of days before it; no arrow when there was nothing before. */
function change(now: number, before: number, period: PeriodDays, upIsGood: boolean): Pick<BoardTile, "line" | "mood" | "note"> {
  if (!before) return { note: "Nothing before this" };
  const pct = Math.round(((now - before) / before) * 100);
  return {
    line: pct === 0 ? "No change" : `${pct > 0 ? "↑" : "↓"} ${Math.abs(pct)}%`,
    mood: !upIsGood || pct === 0 ? "plain" : pct > 0 ? "good" : "bad",
    note: `vs ${period} days before`,
  };
}

export async function boardTiles(period: PeriodDays): Promise<Got<BoardTile>[]> {
  const t = today();
  const from = addDays(t, 1 - period);
  const prev = addDays(from, -period);
  const [orders, pos, noPo] = await Promise.all([boardOrders(), placedPos(), unbought()]);
  const two = <T,>(rows: T[], date: (r: T) => string, value: (r: T) => number) => {
    let now = 0;
    let before = 0;
    for (const r of rows) {
      const d = date(r);
      if (d > t || d < prev) continue;
      if (d >= from) now += value(r);
      else before += value(r);
    }
    return [now, before] as const;
  };
  const tile = <T,>(got: Got<T>, f: (d: T) => BoardTile): Got<BoardTile> => (got.ok ? { ok: true, data: f(got.data) } : got);
  return [
    tile(orders, (rows) => {
      const [n, b] = two(rows, (o) => o.orderDate, () => 1);
      return { key: "orders", tone: "primary", icon: "shirt", label: "Orders received", value: String(n), href: "/orders/garment-orders", ...change(n, b, period, true) };
    }),
    tile(orders, (rows) => {
      const [n, b] = two(rows, (o) => o.orderDate, (o) => o.pcs);
      return { key: "pcs", tone: "success", icon: "layers", label: "Pieces ordered", value: fmtCompactNumber(n), href: "/orders/garment-orders", ...change(n, b, period, true) };
    }),
    tile(pos, (rows) => {
      const [n, b] = two(rows, (p) => p.orderDate, (p) => p.value);
      // Buying more is neither good nor bad, so its arrow carries no colour.
      return { key: "po", tone: "warning", icon: "shopping-cart", label: "PO value", value: fmtCompactInr(n), href: "/purchase/orders", ...change(n, b, period, false) };
    }),
    tile(noPo, (rows) => {
      const late = rows.filter((o) => o.deliveryDate! < t).length;
      return {
        key: "nopo",
        tone: "danger",
        icon: "triangle-alert",
        label: "No PO placed",
        value: String(rows.length),
        line: late ? `${late} late` : undefined,
        mood: "bad",
        note: `${late ? "Rest due" : "Due"} by ${fmtDate(addDays(t, DUE_WITHIN))}`,
        href: "/purchase/requirement-po",
      };
    }),
  ];
}

/* ------------------------------------------------------------------ *
 * Orders by step
 * ------------------------------------------------------------------ */

export async function boardSteps(): Promise<Got<{ slices: RingSlice[]; total: number }>> {
  const [orders, pos] = await Promise.all([boardOrders(), placedPos()]);
  if (!orders.ok) return orders;
  // Without the POs, "material coming" would read zero — a wrong answer that looks like a real one.
  if (!pos.ok) return pos;
  const bought = boughtFor(pos.data);
  const open = orders.data.filter((o) => o.open);
  const count = (f: (o: BoardOrder) => boolean) => open.filter(f).length;
  return {
    ok: true,
    data: {
      total: open.length,
      slices: [
        { label: "Plans to make", count: count((o) => !o.approved && !o.planned), tone: "muted" },
        { label: "Budget to finish", count: count((o) => !o.approved && o.planned), tone: "warning" },
        { label: "Material to buy", count: count((o) => o.approved && !bought.has(o.id)), tone: "primary" },
        { label: "Material coming", count: count((o) => o.approved && bought.has(o.id)), tone: "success" },
      ],
    },
  };
}

/* ------------------------------------------------------------------ *
 * Buying: by week, deliveries, suppliers
 * ------------------------------------------------------------------ */

const WEEKS = 6;

export async function boardWeeks(): Promise<Got<WeekBar[]>> {
  const pos = await placedPos();
  if (!pos.ok) return pos;
  const first = addDays(startOfWeek(today()), -(WEEKS - 1) * 7);
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const d = addDays(first, i * 7);
    return { label: `${d.slice(8, 10)}/${d.slice(5, 7)}`, placed: 0, received: 0 };
  });
  const at = (d: string) => (d >= first ? weeks[Math.floor(daysBetween(first, d) / 7)] : undefined);
  for (const p of pos.data) {
    const w = at(p.orderDate);
    if (w) w.placed += p.value;
  }
  const sb = await createClient();
  const grn = await fetchAll((a, b) =>
    sb
      .from("grn_line_items")
      .select("received_qty, accepted_qty, pol:po_line_items!po_line_item_id(unit_price), grn:grns!grn_id!inner(grn_date, status)")
      .gte("grn.grn_date", first)
      .not("po_line_item_id", "is", null)
      .order("id")
      .range(a, b),
  );
  if (grn.error) return error(grn.error.message);
  type G = { received_qty: unknown; accepted_qty: unknown; pol: { unit_price: unknown } | null; grn: { grn_date: string; status: string | null } };
  for (const g of grn.data as unknown as G[]) {
    if (g.grn.status === "cancelled") continue;
    const w = at(g.grn.grn_date.slice(0, 10));
    if (w) w.received += (Number(g.accepted_qty ?? g.received_qty) || 0) * (Number(g.pol?.unit_price) || 0);
  }
  return { ok: true, data: weeks };
}

export async function boardDeliveries(): Promise<Got<{ slices: RingSlice[]; total: number }>> {
  const pos = await placedPos();
  if (!pos.ok) return pos;
  const n = (...s: string[]) => pos.data.filter((p) => s.includes(p.status)).length;
  return {
    ok: true,
    data: {
      total: pos.data.length,
      slices: [
        { label: "Received", count: n("received", "closed"), tone: "success" },
        { label: "Part received", count: n("partially_received"), tone: "warning" },
        { label: "Not received", count: n("approved"), tone: "muted" },
      ],
    },
  };
}

export async function boardSuppliers(): Promise<Got<TopSupplier[]>> {
  const pos = await placedPos();
  if (!pos.ok) return pos;
  const by = new Map<string, number>();
  for (const p of pos.data) by.set(p.vendor, (by.get(p.vendor) ?? 0) + p.value);
  const top = [...by].sort((a, b) => b[1] - a[1]).slice(0, 5);
  // The bar compares the five with each other, so the biggest fills it.
  return { ok: true, data: top.map(([vendor, value]) => ({ vendor, value: fmtCompactInr(value), share: top[0][1] ? Math.round((value / top[0][1]) * 100) : 0 })) };
}

/* ------------------------------------------------------------------ *
 * Stock
 * ------------------------------------------------------------------ */

const stockItems = cache(async (): Promise<Got<Map<string, Set<string>>>> => {
  const res = await loadStock();
  if (!res.ok) return res.reason === "access" ? ACCESS : error(res.message ?? "Stock could not be read");
  const by = new Map<string, Set<string>>();
  for (const r of res.data.read.rows) {
    if (r.qty <= 0) continue;
    const set = by.get(r.store) ?? new Set<string>();
    set.add(r.item);
    by.set(r.store, set);
  }
  return { ok: true, data: by };
});

export async function boardStores(): Promise<Got<StoreRow[]>> {
  const stock = await stockItems();
  if (!stock.ok) return stock;
  // An empty store is a row too, so the list does not change length as stock moves.
  const sb = await createClient();
  const { data, error: e } = await sb.from("stores").select("name").eq("is_active", true).neq("store_type", "transit").order("name");
  if (e) return error(e.message);
  const names = new Set([...stock.data.keys(), ...(data ?? []).map((s) => s.name as string)]);
  const rows = [...names].map((name) => ({ name, items: stock.data.get(name)?.size ?? 0 }));
  const total = rows.reduce((n, r) => n + r.items, 0);
  return {
    ok: true,
    data: rows
      .sort((a, b) => b.items - a.items || a.name.localeCompare(b.name))
      .slice(0, 5)
      .map((r) => ({ name: r.name.replace(/ Store$/i, ""), items: r.items, share: total ? Math.round((r.items / total) * 100) : 0 })),
  };
}

/* ------------------------------------------------------------------ *
 * Costing to store, approvals
 * ------------------------------------------------------------------ */

/** A step the person may not open shows a dash, never a zero. */
export async function boardFlow(): Promise<FlowStep[]> {
  const sb = await createClient();
  const [orders, pos, stock, costings] = await Promise.all([
    boardOrders(),
    placedPos(),
    stockItems(),
    canViewHref("/sales/sample-costing").then((may) =>
      may ? sb.from("cost_sheets").select("id", { count: "exact", head: true }).eq("status", "submitted") : null,
    ),
  ]);
  const dash = "—";
  return [
    { icon: "file-text", label: "Costings", value: costings && !costings.error ? String(costings.count ?? 0) : dash, note: "submitted", href: "/sales/sample-costing" },
    { icon: "shirt", label: "Orders", value: orders.ok ? String(orders.data.filter((o) => o.open).length) : dash, note: "open", href: "/orders/garment-orders" },
    {
      icon: "truck",
      label: "Suppliers",
      value: pos.ok ? String(new Set(pos.data.filter((p) => p.openQty > 0).map((p) => p.vendor)).size) : dash,
      note: "with open POs",
      href: "/purchase/orders",
    },
    {
      icon: "warehouse",
      label: "Stores",
      value: stock.ok ? String([...stock.data.values()].reduce((n, s) => n + s.size, 0)) : dash,
      note: "items in stock",
      href: "/stores/overview",
    },
  ];
}

export async function boardActivity(caps: DashboardCaps): Promise<Got<ActivityRow[]>> {
  try {
    return {
      ok: true,
      data: (await getActivity(caps)).map((a) => ({
        key: a.key,
        // The number first: on a narrow card the cut falls on the words, not on it.
        title: a.ref ? `${shortRe(a.ref)} · ${a.title}` : a.title,
        at: a.at,
        href: a.href,
      })),
    };
  } catch (e) {
    return error(e instanceof Error ? e.message : String(e));
  }
}

export async function boardApprovals(): Promise<number> {
  return (await loadMyApprovals())?.waiting ?? 0;
}
