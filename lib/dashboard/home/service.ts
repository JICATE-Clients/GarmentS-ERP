import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { addDays, daysBetween, startOfMonth, startOfWeek, today } from "@/lib/calendar";
import { loadMyApprovals, loadOrders, loadPurchase, loadSteps, loadStock, type OrderFact, type PoFact } from "@/lib/analytics/sources";
import { poTiming } from "@/lib/analytics/compute";
import { loadOrderProgress, type ProgressRow } from "@/lib/orders/progress/service";
import { RISK_LABELS } from "@/lib/orders/progress/engine";
import { getRequirementLines } from "@/lib/purchase/re-po/service";
import { getMyQueue } from "@/lib/approvals/service";
import { workflowLabel } from "@/lib/approvals/workflows";
import { myIdentity } from "@/lib/overview/me";
import { fmtDate } from "@/lib/format";
import { fmtCompactInr } from "../format";
import { getActivity } from "../service";
import type { DashboardCaps } from "../types";
import type { Lens } from "./lens";
import type {
  ActivityRow,
  BarRow,
  CashWeek,
  DonutSlice,
  Got,
  InboundRow,
  KpiTile,
  Mood,
  NeedItem,
  PreviewRow,
  RiskRow,
  ShipDay,
  SupplierRow,
  TaskRow,
  TrendData,
} from "./types";

/**
 * HOME — the figures behind every card of the role views (plan v3,
 * https://claude.ai/artifact/PgX7kg5HJTRyDJhCTqSsiu).
 *
 * NOTHING HERE IS A NEW SOURCE OF TRUTH. Orders and risk are `loadOrderProgress`
 * (the Order Progress screen's own reader, so "late" means the same thing on both),
 * POs are `loadPurchase`, stock is the stock statement, requirements are Raise PO's
 * `po_requirement_lines`. Each is `cache()`d per request, so a dozen cards pay for
 * each read once.
 *
 * A FAILED READ IS AN ERROR, NOT AN EMPTY CARD — the empty-report trap AGENTS.md names:
 * "nothing late" is a real answer, so a failed query must never draw as one.
 *
 * Unit scoping is RLS's (allocated units only); nothing here filters by location.
 */

type SB = Awaited<ReturnType<typeof createClient>>;
const num = (v: unknown) => (v == null ? 0 : Number(v) || 0);
const errOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fail = <T>(e: unknown): Got<T> => ({ ok: false, reason: "error", message: errOf(e) });
const ACCESS = { ok: false, reason: "access" } as const;
const title = (s: string) => s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-IN")} ${n === 1 ? one : many}`;
const OPEN_STATE = new Set(["pending", "in_progress", "overdue"]);

/* ------------------------------------------------------------------ *
 * Shared reads
 * ------------------------------------------------------------------ */

const progress = cache(async (): Promise<Got<ProgressRow[]>> => {
  try {
    return { ok: true, data: await loadOrderProgress(await createClient(), today()) };
  } catch (e) {
    return fail(e);
  }
});

const DONE_RISK = new Set(["shipped", "closed", "cancelled"]);

/** Live orders in this view: a merchandiser sees their own, everyone else every order. */
const liveOrders = cache(async (lens: Lens): Promise<Got<ProgressRow[]>> => {
  const p = await progress();
  if (!p.ok) return p;
  const live = p.data.filter((r) => !DONE_RISK.has(r.progress.risk.level));
  if (lens !== "mer") return { ok: true, data: live };
  const me = await myIdentity();
  // No staff row → the person owns no orders; show every order rather than an empty view.
  return { ok: true, data: me.staffId ? live.filter((r) => r.merchandiserId === me.staffId) : live };
});

const orderFacts = cache(async (lens: Lens): Promise<Got<OrderFact[]>> => {
  const res = await loadOrders();
  if (!res.ok) return res.reason === "access" ? ACCESS : { ok: false, reason: "error", message: res.message };
  if (lens !== "mer") return { ok: true, data: res.data };
  const me = await myIdentity();
  return { ok: true, data: me.staffId ? res.data.filter((o) => o.merchandiserId === me.staffId) : res.data };
});

const pos = cache(async (): Promise<Got<PoFact[]>> => {
  const res = await loadPurchase();
  if (!res.ok) return res.reason === "access" ? ACCESS : { ok: false, reason: "error", message: res.message };
  return { ok: true, data: res.data };
});

const isOpenPo = (p: PoFact) => p.placed && p.openQty > 0 && p.status !== "closed";

const orderHref = (r: ProgressRow) => `/orders/progress?open=${r.salesOrderId}`;
const reOf = (r: ProgressRow) => r.orderNumber?.trim() || r.amendmentCode || "—";

/* ------------------------------------------------------------------ *
 * Orders: at risk, pipeline, ship dates
 * ------------------------------------------------------------------ */

function riskMood(level: string): Mood {
  return level === "late" ? "bad" : level === "at_risk" ? "warn" : level === "on_track" ? "good" : "plain";
}

export async function homeRisk(lens: Lens): Promise<Got<{ rows: RiskRow[]; total: number }>> {
  const live = await liveOrders(lens);
  if (!live.ok) return live;
  const t = today();
  const bad = live.data
    .filter((r) => r.progress.risk.level === "late" || r.progress.risk.level === "at_risk")
    .sort(
      (a, b) =>
        (a.progress.risk.level === "late" ? 0 : 1) - (b.progress.risk.level === "late" ? 0 : 1) ||
        (a.deliveryDate ?? "9999").localeCompare(b.deliveryDate ?? "9999"),
    );
  const rows = bad.slice(0, 6).map((r): RiskRow => {
    const d = r.deliveryDate ? daysBetween(t, r.deliveryDate) : null;
    return {
      key: r.salesOrderId,
      reNo: reOf(r),
      buyer: r.customer ?? "No buyer",
      cause: r.progress.risk.cause ?? RISK_LABELS[r.progress.risk.level],
      days: d == null ? "No date" : d < 0 ? `${-d} d late` : d === 0 ? "Ships today" : `${d} d left`,
      mood: riskMood(r.progress.risk.level),
      href: orderHref(r),
    };
  });
  return { ok: true, data: { rows, total: bad.length } };
}

export async function homePipeline(lens: Lens): Promise<Got<{ rows: BarRow[]; total: number; finding: string }>> {
  const live = await liveOrders(lens);
  if (!live.ok) return live;
  // Each order counted at its CURRENT stage: the first one not yet finished.
  const at = new Map<string, { label: string; order: number; n: number; late: number }>();
  for (const r of live.data) {
    const stages = r.progress.stages;
    const i = stages.findIndex((s) => OPEN_STATE.has(s.view.state));
    const s = i >= 0 ? stages[i] : null;
    const label = s?.label ?? "Ready to ship";
    const cur = at.get(label) ?? { label, order: i >= 0 ? i : 99, n: 0, late: 0 };
    cur.n++;
    if (s?.view.state === "overdue") cur.late++;
    at.set(label, cur);
  }
  const list = [...at.values()].sort((a, b) => a.order - b.order);
  const top = [...list].sort((a, b) => b.n - a.n)[0];
  const rows = list.map(
    (x): BarRow => ({
      key: x.label,
      label: x.label,
      value: x.n,
      display: x.late ? `${x.n} · ${x.late} late` : String(x.n),
      mood: x.late ? "warn" : "plain",
      href: "/orders/progress",
    }),
  );
  return {
    ok: true,
    data: {
      rows,
      total: live.data.length,
      finding: top ? `${top.label} holds the most: ${plural(top.n, "order")}` : "No open orders",
    },
  };
}

export async function homeShip(lens: Lens): Promise<Got<{ days: ShipDay[]; finding: string }>> {
  const live = await liveOrders(lens);
  if (!live.ok) return live;
  const t = today();
  const days: ShipDay[] = Array.from({ length: 14 }, (_, i) => {
    const date = addDays(t, i);
    return { date, label: date.slice(8, 10), orders: 0, unpacked: 0 };
  });
  for (const r of live.data) {
    if (!r.deliveryDate) continue;
    const i = daysBetween(t, r.deliveryDate);
    if (i < 0 || i > 13) continue;
    days[i].orders++;
    const pack = r.progress.stages.find((s) => s.key === "PACK");
    if (pack && OPEN_STATE.has(pack.view.state)) days[i].unpacked++;
  }
  const busiest = [...days].sort((a, b) => b.unpacked - a.unpacked || b.orders - a.orders)[0];
  const total = days.reduce((n, d) => n + d.orders, 0);
  const finding = !total
    ? "Nothing ships in the next 14 days."
    : busiest.unpacked
      ? `${plural(busiest.orders, "order")} ship on ${fmtDate(busiest.date)}; ${busiest.unpacked} not packed yet.`
      : `${plural(total, "order")} ship in the next 14 days, all packed.`;
  return { ok: true, data: { days, finding } };
}

/* ------------------------------------------------------------------ *
 * Material readiness — "Can we start cutting?"
 * ------------------------------------------------------------------ */

export async function homeReady(lens: Lens): Promise<Got<{ rows: BarRow[]; finding: string }>> {
  const orders = await orderFacts(lens);
  if (!orders.ok) return orders;
  const t = today();
  // Nearest ship date first: those are the orders whose material matters this week.
  const open = orders.data
    .filter((o) => o.deliveryDate && o.deliveryDate >= addDays(t, -30))
    .sort((a, b) => (a.deliveryDate ?? "").localeCompare(b.deliveryDate ?? ""))
    .slice(0, 8);
  if (!open.length) return { ok: true, data: { rows: [], finding: "No open orders with a ship date." } };
  try {
    const sb = await createClient();
    const ids = open.map((o) => o.id);
    const [reqs, lines] = await Promise.all([
      getRequirementLines(ids),
      sb.from("po_line_items").select("garment_order_id, req_key, quantity, received_qty, po:purchase_orders!purchase_order_id(status)").in("garment_order_id", ids),
    ]);
    if (lines.error) throw new Error(lines.error.message);
    type L = { garment_order_id: string; req_key: string | null; quantity: unknown; received_qty: unknown; po: { status: string } | null };
    const got = new Map<string, number>();
    for (const l of (lines.data ?? []) as unknown as L[]) {
      if (!l.req_key || l.po?.status === "cancelled") continue;
      const k = `${l.garment_order_id}|${l.req_key.toUpperCase()}`;
      got.set(k, (got.get(k) ?? 0) + num(l.received_qty));
    }
    const per = new Map<string, { lines: number; in: number; share: number; notOrdered: number }>();
    for (const r of reqs) {
      if (!r.garment_order_id || r.required_qty <= 0) continue;
      const cur = per.get(r.garment_order_id) ?? { lines: 0, in: 0, share: 0, notOrdered: 0 };
      const rec = got.get(`${r.garment_order_id}|${r.req_key.toUpperCase()}`) ?? 0;
      cur.lines++;
      // A share per LINE, never a sum of quantities: kg of yarn and pieces of labels do not add.
      cur.share += Math.min(rec / r.required_qty, 1);
      if (rec >= r.required_qty) cur.in++;
      if (r.ordered_qty <= 0) cur.notOrdered++;
      per.set(r.garment_order_id, cur);
    }
    const rows = open.map((o): BarRow => {
      const p = per.get(o.id);
      if (!p || !p.lines) return { key: o.id, label: o.reNo, value: 0, display: "No BOM", mood: "plain", href: "/purchase/requirement-po" };
      const pct = Math.round((p.share / p.lines) * 100);
      return {
        key: o.id,
        label: o.reNo,
        value: pct,
        display: `${pct}% · ${p.in}/${p.lines}`,
        mood: pct >= 100 ? "good" : p.notOrdered ? "bad" : pct >= 60 ? "warn" : "bad",
        href: "/purchase/requirement-po",
      };
    });
    const unordered = [...per.values()].reduce((n, p) => n + p.notOrdered, 0);
    const ready = rows.filter((r) => r.value >= 100).length;
    return {
      ok: true,
      data: {
        rows,
        finding: `${ready} of ${rows.length} orders have every material in${unordered ? ` · ${plural(unordered, "line")} not ordered yet` : ""}.`,
      },
    };
  } catch (e) {
    const m = errOf(e);
    return /permission|42501|not allowed/i.test(m) ? ACCESS : fail(e);
  }
}

/* ------------------------------------------------------------------ *
 * Trend — orders booked vs PO raised vs GRN received, by week
 * ------------------------------------------------------------------ */

const WEEKS = 12;

function weekIndex(starts: string[], date: string): number {
  for (let i = starts.length - 1; i >= 0; i--) if (date >= starts[i]) return i;
  return -1;
}

export const homeTrend = cache(async (lens: Lens): Promise<Got<TrendData>> => {
  const t = today();
  const first = addDays(startOfWeek(t), -(WEEKS - 1) * 7);
  const starts = Array.from({ length: WEEKS }, (_, i) => addDays(first, i * 7));
  const [orders, po] = await Promise.all([orderFacts(lens), pos()]);
  if (!orders.ok && !po.ok) return orders;
  const o = new Array<number>(WEEKS).fill(0);
  const p = new Array<number>(WEEKS).fill(0);
  const g = new Array<number>(WEEKS).fill(0);
  if (orders.ok) for (const x of orders.data) {
    const i = x.orderDate >= first ? weekIndex(starts, x.orderDate) : -1;
    if (i >= 0) o[i] += x.valueInr ?? 0;
  }
  if (po.ok) {
    for (const x of po.data) {
      const i = x.placed && x.orderDate >= first ? weekIndex(starts, x.orderDate) : -1;
      if (i >= 0) p[i] += x.value;
    }
    const sb: SB = await createClient();
    const res = await sb
      .from("grn_line_items")
      .select("received_qty, accepted_qty, pol:po_line_items!po_line_item_id(unit_price), grn:grns!grn_id(grn_date, status)")
      .not("po_line_item_id", "is", null);
    if (res.error) return { ok: false, reason: "error", message: res.error.message };
    type G = { received_qty: unknown; accepted_qty: unknown; pol: { unit_price: unknown } | null; grn: { grn_date: string | null; status: string | null } | null };
    for (const x of (res.data ?? []) as unknown as G[]) {
      const d = x.grn?.grn_date?.slice(0, 10);
      if (!d || d < first || x.grn?.status === "cancelled") continue;
      const i = weekIndex(starts, d);
      const qty = x.accepted_qty == null ? num(x.received_qty) : num(x.accepted_qty);
      if (i >= 0) g[i] += qty * num(x.pol?.unit_price);
    }
  }
  const last4 = (a: number[]) => a.slice(-4).reduce((s, v) => s + v, 0);
  return {
    ok: true,
    data: {
      labels: starts.map((s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`),
      orders: o,
      po: p,
      grn: g,
      finding: `Last 4 weeks: ${fmtCompactInr(last4(o))} booked · ${fmtCompactInr(last4(p))} bought · ${fmtCompactInr(last4(g))} received`,
    },
  };
});

/* ------------------------------------------------------------------ *
 * Buying vs budget
 * ------------------------------------------------------------------ */

export const homeBudget = cache(async (): Promise<Got<{ rows: BarRow[]; finding: string; overall: number | null; overPos: number }>> => {
  const po = await pos();
  if (!po.ok) return po;
  const sb = await createClient();
  const budgets = await sb.from("order_budgets").select("id").eq("status", "approved");
  if (budgets.error) return /permission/i.test(budgets.error.message) ? ACCESS : { ok: false, reason: "error", message: budgets.error.message };
  const ids = (budgets.data ?? []).map((b) => b.id as string);
  const [bl, pl] = await Promise.all([
    ids.length
      ? sb.from("order_budget_lines").select("garment_order_id, item_id, rate, qty, ex_rate, currency_code").in("budget_id", ids).not("item_id", "is", null)
      : Promise.resolve({ data: [], error: null }),
    sb.from("po_line_items").select("garment_order_id, item_id, unit_price, quantity, item_class, po:purchase_orders!purchase_order_id(status)").not("garment_order_id", "is", null),
  ]);
  if (bl.error) return { ok: false, reason: "error", message: bl.error.message };
  if (pl.error) return { ok: false, reason: "error", message: pl.error.message };

  // The budget rate per (order, item), qty-weighted, in INR.
  const rate = new Map<string, { amt: number; qty: number }>();
  type B = { garment_order_id: string | null; item_id: string | null; rate: unknown; qty: unknown; ex_rate: unknown; currency_code: string | null };
  for (const b of (bl.data ?? []) as B[]) {
    if (!b.garment_order_id || !b.item_id || num(b.rate) <= 0) continue;
    const cur = (b.currency_code ?? "INR").toUpperCase();
    const inr = cur === "INR" ? num(b.rate) : num(b.rate) * (num(b.ex_rate) || 1);
    const q = num(b.qty) || 1;
    const k = `${b.garment_order_id}|${b.item_id}`;
    const x = rate.get(k) ?? { amt: 0, qty: 0 };
    x.amt += inr * q;
    x.qty += q;
    rate.set(k, x);
  }
  const PLACED = new Set(["approved", "partially_received", "received", "closed", "pending_approval"]);
  const byClass = new Map<string, { bought: number; atBudget: number; unbudgeted: number }>();
  type P = { garment_order_id: string; item_id: string | null; unit_price: unknown; quantity: unknown; item_class: string | null; po: { status: string } | null };
  for (const l of (pl.data ?? []) as unknown as P[]) {
    if (!PLACED.has(l.po?.status ?? "")) continue;
    const cls = title(l.item_class?.trim() || "Other");
    const x = byClass.get(cls) ?? { bought: 0, atBudget: 0, unbudgeted: 0 };
    const q = num(l.quantity);
    const r = l.item_id ? rate.get(`${l.garment_order_id}|${l.item_id}`) : undefined;
    if (r && r.qty) {
      x.bought += q * num(l.unit_price);
      x.atBudget += q * (r.amt / r.qty);
    } else {
      x.unbudgeted += q * num(l.unit_price);
    }
    byClass.set(cls, x);
  }
  const rows: BarRow[] = [];
  let bought = 0;
  let atBudget = 0;
  for (const [cls, x] of [...byClass].sort((a, b) => b[1].bought - a[1].bought)) {
    if (!x.atBudget) continue;
    bought += x.bought;
    atBudget += x.atBudget;
    const idx = (x.bought / x.atBudget) * 100;
    const d = idx - 100;
    rows.push({
      key: cls,
      label: cls,
      value: idx,
      marker: 100,
      display: `${d > 0 ? "+" : ""}${d.toFixed(1)}%`,
      mood: d > 2 ? "bad" : d > 0 ? "warn" : "good",
      href: "/purchase/over-budget",
    });
  }
  const overall = atBudget ? (bought / atBudget) * 100 - 100 : null;
  const overPos = po.data.filter((p) => p.overBudgetReason && p.status !== "cancelled").length;
  const worst = [...rows].sort((a, b) => b.value - a.value)[0];
  const unbudgeted = [...byClass.values()].reduce((n, x) => n + x.unbudgeted, 0);
  const finding = !rows.length
    ? "No PO line matches an approved budget yet."
    : worst && worst.value > 100
      ? `${worst.label} is ${worst.display} against budget${overPos ? ` · ${plural(overPos, "PO")} raised above budget` : ""}.`
      : `Every class is within budget${unbudgeted ? ` · ${fmtCompactInr(unbudgeted)} bought with no budget line` : ""}.`;
  return { ok: true, data: { rows, finding, overall, overPos } };
});

/* ------------------------------------------------------------------ *
 * Money in and out — next 4 weeks
 * ------------------------------------------------------------------ */

export async function homeCash(caps: DashboardCaps): Promise<Got<{ weeks: CashWeek[]; overdueIn: number; undatedOut: number; undatedBills: number; finding: string }>> {
  if (!caps.finance) return ACCESS;
  const sb = await createClient();
  const [rec, pay] = await Promise.all([
    sb.from("receivables").select("due_date, amount_inr, received_fc, exchange_rate, status"),
    sb.from("payables").select("due_date, total_amount, paid_amount, status"),
  ]);
  if (rec.error) return { ok: false, reason: "error", message: rec.error.message };
  if (pay.error) return { ok: false, reason: "error", message: pay.error.message };
  const t = today();
  const weeks: CashWeek[] = Array.from({ length: 4 }, (_, i) => ({ label: i === 0 ? "This week" : `Week ${i + 1}`, inflow: 0, outflow: 0 }));
  const slot = (d: string) => Math.floor(daysBetween(t, d) / 7);
  let overdueIn = 0;
  for (const r of rec.data ?? []) {
    if (r.status === "cancelled") continue;
    const open = Math.max(0, num(r.amount_inr) - num(r.received_fc) * (num(r.exchange_rate) || 1));
    if (!open || !r.due_date) continue;
    const i = slot(r.due_date as string);
    if (i < 0) overdueIn += open;
    else if (i < 4) weeks[i].inflow += open;
  }
  let undatedOut = 0;
  let undatedBills = 0;
  for (const p of pay.data ?? []) {
    if (p.status === "cancelled") continue;
    const owed = Math.max(0, num(p.total_amount) - num(p.paid_amount));
    if (!owed) continue;
    if (!p.due_date) {
      undatedOut += owed;
      undatedBills++;
      continue;
    }
    const i = Math.max(0, slot(p.due_date as string));
    if (i < 4) weeks[i].outflow += owed;
  }
  const short = weeks.find((w) => w.outflow > w.inflow);
  const finding = undatedBills
    ? `${plural(undatedBills, "vendor bill")} (${fmtCompactInr(undatedOut)}) carry no due date, so they cannot be placed in a week.`
    : short
      ? `${short.label} pays out more than it brings in.`
      : "Money coming in covers every week.";
  return { ok: true, data: { weeks, overdueIn, undatedOut, undatedBills, finding } };
}

/* ------------------------------------------------------------------ *
 * Approvals
 * ------------------------------------------------------------------ */

export async function homeApprovals(): Promise<Got<{ slices: DonutSlice[]; total: number; oldest: string | null }>> {
  const sb = await createClient();
  const since = `${addDays(today(), -30)}T00:00:00`;
  const [runs, open] = await Promise.all([
    sb.from("approval_runs").select("status").gte("started_at", since),
    sb
      .from("approval_runs")
      .select("workflow_key, current_step_started_at, started_at, sla_due_at")
      .eq("status", "in_progress")
      .order("current_step_started_at", { ascending: true, nullsFirst: false })
      .limit(1),
  ]);
  if (runs.error) return { ok: false, reason: "error", message: runs.error.message };
  const count = (s: string) => (runs.data ?? []).filter((r) => r.status === s).length;
  const slices: DonutSlice[] = [
    { label: "Approved", count: count("completed"), mood: "good" },
    { label: "Waiting", count: count("in_progress"), mood: "plain" },
    { label: "Rejected", count: count("rejected"), mood: "bad" },
    { label: "Cancelled", count: count("cancelled"), mood: "warn" },
  ];
  const o = (open.data ?? [])[0] as { workflow_key: string; current_step_started_at: string | null; started_at: string; sla_due_at: string | null } | undefined;
  let oldest: string | null = null;
  if (o) {
    const since0 = (o.current_step_started_at ?? o.started_at).slice(0, 10);
    const d = daysBetween(since0, today());
    const late = o.sla_due_at && o.sla_due_at.slice(0, 10) < today();
    oldest = `Oldest waiting: ${workflowLabel(o.workflow_key)}, ${plural(d, "day")}${late ? " · past its deadline" : ""}.`;
  }
  return { ok: true, data: { slices, total: slices.reduce((n, s) => n + s.count, 0), oldest } };
}

/* ------------------------------------------------------------------ *
 * My tasks
 * ------------------------------------------------------------------ */

export async function homeTasks(lens: Lens): Promise<Got<TaskRow[]>> {
  const t = today();
  const out: TaskRow[] = [];
  try {
    const q = await getMyQueue({ limit: 20 });
    for (const it of q.items) {
      const due = it.sla_due_at?.slice(0, 10) ?? null;
      const group: TaskRow["group"] = it.is_overdue ? "Overdue" : due === t ? "Today" : "This week";
      out.push({
        key: `a-${it.run_id}`,
        title: `${workflowLabel(it.workflow_key)} · ${it.step_label}`,
        module: "Approval",
        due: due ? fmtDate(due) : `${Math.round(it.waiting_hours / 24)} d waiting`,
        group,
        mood: group === "Overdue" ? "bad" : group === "Today" ? "warn" : "plain",
        href: "/approvals",
      });
    }
  } catch {
    /* the queue is the person's own; a failed read leaves the T&A half standing */
  }
  if (lens === "mer" || lens === "md") {
    const [steps, mine] = await Promise.all([loadSteps(), orderFacts(lens)]);
    if (steps.ok && mine.ok) {
      const ids = new Set(mine.data.map((o) => o.id));
      const horizon = addDays(t, 7);
      for (const s of steps.data) {
        if (s.actual || !s.orderId || !ids.has(s.orderId) || s.target > horizon) continue;
        const group: TaskRow["group"] = s.target < t ? "Overdue" : s.target === t ? "Today" : "This week";
        out.push({
          key: `s-${s.orderId}-${s.label}`,
          title: `${s.label} · ${s.reNo}`,
          module: s.source,
          due: fmtDate(s.target),
          group,
          mood: group === "Overdue" ? "bad" : group === "Today" ? "warn" : "plain",
          href: "/orders/progress",
        });
      }
    }
  }
  const RANK = { Overdue: 0, Today: 1, "This week": 2, Later: 3 } as const;
  return { ok: true, data: out.sort((a, b) => RANK[a.group] - RANK[b.group]).slice(0, 8) };
}

/* ------------------------------------------------------------------ *
 * Suppliers, inbound
 * ------------------------------------------------------------------ */

export async function homeSuppliers(): Promise<Got<SupplierRow[]>> {
  const po = await pos();
  if (!po.ok) return po;
  const t = today();
  const by = new Map<string, SupplierRow & { onTimeN: number }>();
  for (const p of po.data) {
    if (!p.placed) continue;
    const x = by.get(p.vendor) ?? { key: p.vendor, vendor: p.vendor, value: 0, open: 0, onTime: null, graded: 0, onTimeN: 0 };
    x.value += p.value;
    if (isOpenPo(p)) x.open += Math.max(0, p.value - p.receivedValue);
    const tm = poTiming(p, t);
    if (tm.state === "on_time" || tm.state === "late") {
      x.graded++;
      if (tm.state === "on_time") x.onTimeN++;
    }
    by.set(p.vendor, x);
  }
  const rows = [...by.values()]
    .sort((a, b) => b.value - a.value)
    .slice(0, 5)
    .map(({ onTimeN, ...r }) => ({ ...r, onTime: r.graded ? Math.round((onTimeN / r.graded) * 100) : null }));
  return { ok: true, data: rows };
}

function whenWord(d: string | null, t: string): { word: string; mood: Mood } {
  if (!d) return { word: "No date", mood: "warn" };
  const n = daysBetween(t, d.slice(0, 10));
  if (n < 0) return { word: `${-n} d late`, mood: "bad" };
  if (n === 0) return { word: "Today", mood: "warn" };
  if (n === 1) return { word: "Tomorrow", mood: "plain" };
  return { word: fmtDate(d.slice(0, 10)), mood: "plain" };
}

export const homeInbound = cache(async (): Promise<Got<InboundRow[]>> => {
  const po = await pos();
  if (!po.ok) return po;
  const t = today();
  const horizon = addDays(t, 7);
  const rows = po.data
    .filter((p) => isOpenPo(p) && (!p.expectedDate || p.expectedDate.slice(0, 10) <= horizon))
    .sort((a, b) => (a.expectedDate ?? "0000").localeCompare(b.expectedDate ?? "0000"))
    .map((p): InboundRow => {
      const w = whenWord(p.expectedDate, t);
      return { key: p.id, when: w.word, vendor: p.vendor, po: p.code, value: Math.max(0, p.value - p.receivedValue), mood: w.mood, href: `/purchase/orders/${p.id}` };
    });
  return { ok: true, data: rows };
});

/* ------------------------------------------------------------------ *
 * Stock
 * ------------------------------------------------------------------ */

const AGE_BANDS: { label: string; max: number; mood: Mood }[] = [
  { label: "0–30 days", max: 30, mood: "good" },
  { label: "31–60 days", max: 60, mood: "plain" },
  { label: "61–90 days", max: 90, mood: "warn" },
  { label: "Over 90 days", max: Number.POSITIVE_INFINITY, mood: "bad" },
];

export const homeStock = cache(
  async (): Promise<Got<{ slices: DonutSlice[]; total: string; unit: string; noBin: number; pendingQc: number | null; lots: number; value: number | null; finding: string }>> => {
    const res = await loadStock();
    if (!res.ok) return res.reason === "access" ? ACCESS : { ok: false, reason: "error", message: res.message };
    const { read, pendingQc } = res.data;
    const rows = read.rows.filter((r) => r.qty > 0);
    const withValue = read.access === "value";
    // The ring counts LOTS per age band (a ring prints its counts, and "955125" is not a
    // count anyone reads); the rupee value rides on the tile and in the finding.
    const bands = AGE_BANDS.map((b) => ({ ...b, lots: 0, v: 0 }));
    let value = 0;
    let noBin = 0;
    for (const r of rows) {
      const v = withValue ? Number((r as { value?: number }).value ?? 0) : 0;
      value += v;
      const b = bands[AGE_BANDS.findIndex((x) => r.age_days <= x.max)];
      b.lots++;
      b.v += v;
      if (!r.bin || r.bin === "—") noBin++;
    }
    const old = withValue ? bands[3].v : bands[3].lots;
    const slices = bands.map((b) => ({ label: b.label, count: b.lots, mood: b.mood }));
    return {
      ok: true,
      data: {
        slices,
        total: withValue ? fmtCompactInr(value) : rows.length.toLocaleString("en-IN"),
        unit: withValue ? "Stock value" : "Lots",
        noBin,
        pendingQc,
        lots: rows.length,
        value: withValue ? value : null,
        finding: old
          ? `${withValue ? fmtCompactInr(old) : plural(old, "lot")} has not moved in over 90 days.`
          : rows.length
            ? "Nothing has sat for more than 90 days."
            : "No stock on hand.",
      },
    };
  },
);

/* ------------------------------------------------------------------ *
 * Activity
 * ------------------------------------------------------------------ */

export async function homeActivity(caps: DashboardCaps): Promise<Got<ActivityRow[]>> {
  try {
    const items = await getActivity(caps);
    return {
      ok: true,
      data: items.slice(0, 7).map((a) => ({
        key: a.key,
        title: a.ref ? `${a.title} · ${a.ref}` : a.title,
        detail: a.detail,
        at: a.at,
        href: a.href,
        badge: a.source.slice(0, 3).toUpperCase(),
      })),
    };
  } catch (e) {
    return fail(e);
  }
}

/* ------------------------------------------------------------------ *
 * Needs you + KPI tiles, per view
 * ------------------------------------------------------------------ */

const riskPreview = (rows: ProgressRow[]): PreviewRow[] =>
  rows.slice(0, 5).map((r) => ({
    key: r.salesOrderId,
    label: `${reOf(r)} · ${r.customer ?? "No buyer"}`,
    sub: r.progress.risk.cause ?? RISK_LABELS[r.progress.risk.level],
    aside: r.deliveryDate ? fmtDate(r.deliveryDate) : undefined,
    href: orderHref(r),
  }));

const poPreview = (list: PoFact[]): PreviewRow[] =>
  list.slice(0, 5).map((p) => ({
    key: p.id,
    label: `${p.code} · ${p.vendor}`,
    sub: p.expectedDate ? `Expected ${fmtDate(p.expectedDate.slice(0, 10))}` : "No expected date",
    aside: fmtCompactInr(p.value),
    href: `/purchase/orders/${p.id}`,
  }));

async function approvalsNeed(): Promise<NeedItem | null> {
  const a = await loadMyApprovals();
  if (!a) return null;
  let preview: PreviewRow[] = [];
  try {
    const q = await getMyQueue({ limit: 5 });
    preview = q.items.map((it) => ({
      key: it.run_id,
      label: workflowLabel(it.workflow_key),
      sub: it.step_label,
      aside: it.is_overdue ? "Overdue" : `${Math.round(it.waiting_hours / 24)} d`,
      href: "/approvals",
    }));
  } catch {
    /* the count still stands without its preview */
  }
  return { key: "approvals", count: a.waiting, label: a.overdue ? `approvals waiting for you · ${a.overdue} overdue` : "approvals waiting for you", mood: a.overdue ? "bad" : "warn", href: "/approvals", preview };
}

export async function homeNeeds(lens: Lens): Promise<NeedItem[]> {
  const t = today();
  const out: (NeedItem | null)[] = [];
  const [live, po, appr] = await Promise.all([liveOrders(lens), pos(), approvalsNeed()]);
  out.push(appr);

  if (lens === "md" || lens === "mer") {
    if (live.ok) {
      const late = live.data.filter((r) => r.progress.risk.level === "late");
      const risk = live.data.filter((r) => r.progress.risk.level === "at_risk");
      out.push({ key: "late", count: late.length, label: lens === "mer" ? "of your orders late" : "orders past ship date", mood: "bad", href: "/orders/progress", preview: riskPreview(late) });
      out.push({ key: "risk", count: risk.length, label: "orders at risk", mood: "warn", href: "/orders/progress", preview: riskPreview(risk) });
    }
  }
  if (lens === "md" && po.ok) {
    const over = po.data.filter((p) => p.overBudgetReason && p.status === "pending_approval");
    out.push({ key: "overbudget", count: over.length, label: "POs above budget waiting", mood: "bad", href: "/purchase/over-budget", preview: poPreview(over) });
  }
  if (lens === "mer") {
    const steps = await loadSteps();
    const mine = await orderFacts(lens);
    if (steps.ok && mine.ok) {
      const ids = new Set(mine.data.map((o) => o.id));
      const due = steps.data.filter((s) => !s.actual && s.orderId && ids.has(s.orderId) && s.target <= t);
      out.push({
        key: "steps",
        count: due.length,
        label: "T&A steps due or overdue",
        mood: due.some((s) => s.target < t) ? "bad" : "warn",
        href: "/orders/progress",
        preview: due.slice(0, 5).map((s) => ({ key: `${s.orderId}-${s.label}`, label: `${s.reNo} · ${s.label}`, sub: s.buyer, aside: fmtDate(s.target), href: "/orders/progress" })),
      });
    }
  }
  if (lens === "pur") {
    try {
      const open = await getRequirementLines();
      const notOrdered = open.filter((l) => l.ordered_qty <= 0);
      const res = new Map<string, number>();
      for (const l of notOrdered) res.set(l.source_no, (res.get(l.source_no) ?? 0) + 1);
      out.push({
        key: "noPo",
        count: res.size,
        label: "orders with lines not ordered",
        mood: "bad",
        href: "/purchase/requirement-po",
        preview: [...res].slice(0, 5).map(([re, n]) => ({ key: re, label: re, sub: plural(n, "line") + " with no PO", href: "/purchase/requirement-po" })),
      });
    } catch {
      /* no purchase access: the item is left out */
    }
    if (po.ok) {
      const late = po.data.filter((p) => isOpenPo(p) && p.expectedDate && p.expectedDate.slice(0, 10) < t);
      const waiting = po.data.filter((p) => p.status === "pending_approval");
      out.push({ key: "latePo", count: late.length, label: "POs past delivery date", mood: "bad", href: "/purchase/orders", preview: poPreview(late) });
      out.push({ key: "waitPo", count: waiting.length, label: "POs waiting approval", mood: "warn", href: "/purchase/po-approval", preview: poPreview(waiting) });
    }
  }
  if (lens === "sto") {
    const [stock, inbound] = await Promise.all([homeStock(), homeInbound()]);
    if (stock.ok) {
      if (stock.data.pendingQc != null) out.push({ key: "qc", count: stock.data.pendingQc, label: "GRN lots waiting QC", mood: "bad", href: "/purchase/grn", preview: [] });
      out.push({ key: "nobin", count: stock.data.noBin, label: "lots with no bin", mood: "warn", href: "/purchase/inventory", preview: [] });
    }
    if (inbound.ok) {
      const today0 = inbound.data.filter((r) => r.when === "Today" || r.mood === "bad");
      out.push({
        key: "trucks",
        count: today0.length,
        label: "deliveries due today or late",
        mood: "warn",
        href: "/purchase/orders",
        preview: today0.slice(0, 5).map((r) => ({ key: r.key, label: `${r.po} · ${r.vendor}`, sub: r.when, aside: fmtCompactInr(r.value), href: r.href })),
      });
    }
  }
  return out.filter((x): x is NeedItem => !!x);
}

/** A delta only where both periods are real: this month to date vs the same days last month. */
function monthDelta(cur: number, prev: number, upIsGood: boolean): KpiTile["delta"] {
  if (!prev) return undefined;
  const pct = ((cur - prev) / prev) * 100;
  const up = pct >= 0;
  return { text: `${up ? "▲" : "▼"} ${Math.abs(pct).toFixed(1)}% vs last month`, good: up === upIsGood };
}

function weekly(dates: { date: string; v: number }[], weeks = 8): number[] {
  const t = today();
  const first = addDays(startOfWeek(t), -(weeks - 1) * 7);
  const starts = Array.from({ length: weeks }, (_, i) => addDays(first, i * 7));
  const out = new Array<number>(weeks).fill(0);
  for (const d of dates) {
    const i = d.date >= first ? weekIndex(starts, d.date) : -1;
    if (i >= 0) out[i] += d.v;
  }
  return out;
}

export async function homeKpis(lens: Lens, caps: DashboardCaps): Promise<Got<KpiTile[]>[]> {
  const t = today();
  const m0 = startOfMonth(t);
  const lm0 = startOfMonth(addDays(m0, -1));
  const lmSame = addDays(lm0, daysBetween(m0, t));
  const [live, orders, po] = await Promise.all([liveOrders(lens), orderFacts(lens), pos()]);
  const one = <T>(g: Got<T>, f: (d: T) => KpiTile): Got<KpiTile[]> => (g.ok ? { ok: true, data: [f(g.data)] } : g);

  const tiles: Got<KpiTile[]>[] = [];
  const orderBook = one(orders, (os) => {
    const v = os.reduce((n, o) => n + (o.valueInr ?? 0), 0);
    return {
      key: "book",
      label: lens === "mer" ? "My order book" : "Order book",
      value: fmtCompactInr(v),
      note: `${plural(os.length, "order")} · ${os.filter((o) => o.valueInr == null).length} unpriced`,
      spark: weekly(os.map((o) => ({ date: o.orderDate, v: o.valueInr ?? 0 }))),
      href: "/orders/garment-orders",
      preview: [...os]
        .sort((a, b) => (b.valueInr ?? 0) - (a.valueInr ?? 0))
        .slice(0, 5)
        .map((o) => ({ key: o.id, label: `${o.reNo} · ${o.buyer}`, sub: o.deliveryDate ? `Ships ${fmtDate(o.deliveryDate)}` : "No ship date", aside: o.valueInr == null ? "Unpriced" : fmtCompactInr(o.valueInr), href: "/orders/garment-orders" })),
    };
  });
  const lateTile = one(live, (rows) => {
    const late = rows.filter((r) => r.progress.risk.level === "late");
    return { key: "late", label: lens === "mer" ? "My late orders" : "Late orders", value: String(late.length), note: `of ${plural(rows.length, "open order")}`, mood: late.length ? "bad" : "good", href: "/orders/progress", preview: riskPreview(late) };
  });
  const shipTile = one(live, (rows) => {
    const end = addDays(t, 13);
    const soon = rows.filter((r) => r.deliveryDate && r.deliveryDate >= t && r.deliveryDate <= end).sort((a, b) => (a.deliveryDate ?? "").localeCompare(b.deliveryDate ?? ""));
    return { key: "ship", label: "Shipping in 14 days", value: String(soon.length), note: "orders by ship date", href: "/orders/progress", preview: riskPreview(soon) };
  });
  const poMonth = one(po, (list) => {
    const placed = list.filter((p) => p.placed);
    const cur = placed.filter((p) => p.orderDate >= m0).reduce((n, p) => n + p.value, 0);
    const prev = placed.filter((p) => p.orderDate >= lm0 && p.orderDate <= lmSame).reduce((n, p) => n + p.value, 0);
    return {
      key: "poMonth",
      label: "PO value this month",
      value: fmtCompactInr(cur),
      delta: monthDelta(cur, prev, true),
      note: prev ? undefined : "nothing raised last month to compare",
      spark: weekly(placed.map((p) => ({ date: p.orderDate, v: p.value }))),
      href: "/purchase/orders",
      preview: poPreview(placed.filter((p) => p.orderDate >= m0)),
    };
  });

  if (lens === "md") {
    tiles.push(orderBook, lateTile);
    const b = await homeBudget();
    tiles.push(
      b.ok
        ? {
            ok: true,
            data: [
              {
                key: "budget",
                label: "Buying vs budget",
                value: b.data.overall == null ? "—" : `${b.data.overall > 0 ? "+" : ""}${b.data.overall.toFixed(1)}%`,
                note: b.data.overall == null ? "no PO matches an approved budget" : `${plural(b.data.overPos, "PO")} raised above budget`,
                mood: b.data.overall == null ? undefined : b.data.overall > 0 ? "bad" : "good",
                href: "/purchase/over-budget",
                preview: b.data.rows.map((r) => ({ key: r.key, label: r.label, aside: r.display, href: r.href })),
              },
            ],
          }
        : b,
    );
    tiles.push(poMonth);
    const cash = await homeCash(caps);
    tiles.push(
      cash.ok
        ? {
            ok: true,
            data: [
              {
                key: "cash",
                label: "Due to come in · 4 weeks",
                value: fmtCompactInr(cash.data.weeks.reduce((n, w) => n + w.inflow, 0)),
                note: cash.data.overdueIn ? `${fmtCompactInr(cash.data.overdueIn)} already overdue` : "nothing overdue",
                mood: cash.data.overdueIn ? "bad" : undefined,
                href: "/finance/receivables",
                preview: [],
              },
            ],
          }
        : cash,
    );
  } else if (lens === "mer") {
    tiles.push(orderBook, lateTile, shipTile);
    const ready = await homeReady(lens);
    tiles.push(
      ready.ok
        ? {
            ok: true,
            data: [
              {
                key: "ready",
                label: "Material in",
                value: ready.data.rows.length ? `${Math.round(ready.data.rows.reduce((n, r) => n + r.value, 0) / ready.data.rows.length)}%` : "—",
                note: "average over your next orders",
                href: "/purchase/requirement-po",
                preview: ready.data.rows.map((r) => ({ key: r.key, label: r.label, aside: r.display, href: r.href })),
              },
            ],
          }
        : ready,
    );
    const steps = await loadSteps();
    if (steps.ok && orders.ok) {
      const ids = new Set(orders.data.map((o) => o.id));
      const done = steps.data.filter((s) => s.actual && s.orderId && ids.has(s.orderId) && s.actual >= addDays(t, -30));
      const onTime = done.filter((s) => s.actual! <= s.target).length;
      tiles.push({
        ok: true,
        data: [{ key: "steps", label: "T&A steps on time", value: done.length ? `${Math.round((onTime / done.length) * 100)}%` : "—", note: `${onTime} of ${plural(done.length, "step")} done in 30 days`, href: "/orders/progress", preview: [] }],
      });
    }
  } else if (lens === "pur") {
    tiles.push(poMonth);
    tiles.push(
      one(po, (list) => {
        const open = list.filter(isOpenPo);
        return { key: "open", label: "Open POs", value: String(open.length), note: `${fmtCompactInr(open.reduce((n, p) => n + Math.max(0, p.value - p.receivedValue), 0))} still to come`, href: "/purchase/orders", preview: poPreview(open) };
      }),
    );
    tiles.push(
      one(po, (list) => {
        const late = list.filter((p) => isOpenPo(p) && p.expectedDate && p.expectedDate.slice(0, 10) < t);
        return { key: "latePo", label: "POs past delivery", value: String(late.length), note: "goods not yet in", mood: late.length ? "bad" : "good", href: "/purchase/orders", preview: poPreview(late) };
      }),
    );
    tiles.push(
      one(po, (list) => {
        const over = list.filter((p) => p.overBudgetReason && p.status !== "cancelled");
        return { key: "over", label: "Raised above budget", value: String(over.length), note: "POs with an over-budget reason", mood: over.length ? "warn" : "good", href: "/purchase/over-budget", preview: poPreview(over) };
      }),
    );
    tiles.push(
      one(po, (list) => {
        let graded = 0;
        let ok = 0;
        for (const p of list) {
          const s = poTiming(p, t).state;
          if (s === "on_time" || s === "late") graded++;
          if (s === "on_time") ok++;
        }
        return { key: "ontime", label: "On-time delivery", value: graded ? `${Math.round((ok / graded) * 100)}%` : "—", note: `${ok} of ${plural(graded, "PO")} received`, href: "/purchase/orders", preview: [] };
      }),
    );
  } else {
    const [stock, inbound] = await Promise.all([homeStock(), homeInbound()]);
    tiles.push(
      one(stock, (s) => ({ key: "stock", label: s.unit, value: s.total, note: `${plural(s.lots, "lot")} on hand`, href: "/purchase/inventory", preview: [] })),
      one(stock, (s) => ({ key: "qc", label: "Waiting QC", value: s.pendingQc == null ? "—" : String(s.pendingQc), note: "GRN lots", mood: s.pendingQc ? "bad" : "good", href: "/purchase/grn", preview: [] })),
      one(stock, (s) => ({ key: "nobin", label: "Lots with no bin", value: String(s.noBin), note: "put away needed", mood: s.noBin ? "warn" : "good", href: "/purchase/inventory", preview: [] })),
      one(inbound, (rows) => ({
        key: "inbound",
        label: "Arriving in 7 days",
        value: String(rows.length),
        note: `${fmtCompactInr(rows.reduce((n, r) => n + r.value, 0))} of goods`,
        href: "/purchase/orders",
        preview: rows.slice(0, 5).map((r) => ({ key: r.key, label: `${r.po} · ${r.vendor}`, sub: r.when, aside: fmtCompactInr(r.value), href: r.href })),
      })),
    );
    const sb = await createClient();
    const grn = await sb.from("grns").select("id, code, grn_date").gte("grn_date", addDays(t, -6)).neq("status", "cancelled");
    tiles.push(
      grn.error
        ? /permission/i.test(grn.error.message)
          ? ACCESS
          : { ok: false, reason: "error", message: grn.error.message }
        : { ok: true, data: [{ key: "grn", label: "GRNs this week", value: String((grn.data ?? []).length), note: "last 7 days", href: "/purchase/grn", preview: (grn.data ?? []).slice(0, 5).map((g) => ({ key: g.id as string, label: String(g.code ?? "GRN"), aside: g.grn_date ? fmtDate(String(g.grn_date)) : undefined, href: "/purchase/grn" })) }] },
    );
  }
  return tiles;
}
