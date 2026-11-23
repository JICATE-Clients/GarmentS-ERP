import "server-only";
import { createClient } from "@/lib/supabase/server";
import { getOrderBudget } from "@/lib/orders/budget/service";
import { breakdownOfBudget } from "@/lib/approvals/budget-breakdown";
import { MARGIN_TARGET_PCT } from "@/lib/orders/budget/breakdown";
import { isRefusal } from "@/lib/orders/budget/totals";

/**
 * A KNITTING ORDER OVER BUDGET, AS THE MD SEES IT (spec "Rate Confirmation & Over-Budget Approval
 * System" Phase 1, user 2026-11-17; plan doc/process/rate-confirmation-plan.md Part B).
 *
 * Before this the `knitting_rate` sheet said only "KO/26-27/0004, raised by …". Now, per fabric:
 * RE, Program Qty (kg), Budget Net Rate, Requested Net Rate, the difference per kg and the cost
 * variance; then per RE: what approving takes off its budgeted profit, and its margin before and
 * after against the 15 % target line (`MARGIN_TARGET_PCT`, the budget screens' own line).
 *
 * THE RULES THE SPEC FIXED (D5, D6, §3.3):
 *   * Both rates are NET (basic × (1 + GST)) — the basis the KO's own check uses (0857).
 *   * A line with NO approved budget rate shows "No Budget", never 0 — and its whole requested
 *     amount (kg × net rate) counts as variance: an unbudgeted expense.
 *   * Lines are grouped by their own RE (0836), one margin row per RE.
 *   * Every figure is in kg (Program Qty); rolls and bags never enter.
 *
 * The rates come from `knitting_rate_approval_summary` (0858), which answers the run's approver
 * whatever unit they are working in. The KO cannot be saved while its rate is with the MD (0845),
 * so the requested rates cannot drift under the decision; the margin is the RE's APPROVED budget as
 * it stands now — the figure the decision must protect.
 *
 * An ENRICHMENT, like the PO and budget cards: a failure is an empty map and the row still opens.
 */
export type KnitRateLine = {
  fabric: string;
  category: string | null;
  gsm: number | null;
  reId: string | null;
  reNo: string | null;
  kg: number;
  basic: number;
  net: number;
  /** null = no approved budget rate for this RE and fabric. */
  budget: number | null;
  /** net − budget per kg; null when there is no budget. */
  diff: number | null;
  /** (net − budget) × kg, or the whole kg × net when unbudgeted. */
  variance: number;
};

export type KnitRateRe = {
  reId: string | null;
  reNo: string | null;
  variance: number;
  /** The RE's approved budget: sales and profit. null = could not be read (`note` says why). */
  sales: number | null;
  profit: number | null;
  marginPct: number | null;
  newProfit: number | null;
  newMarginPct: number | null;
  /** Several orders on one budget: the figures are that whole budget's. */
  sharedBudget: boolean;
  note: string | null;
};

export type KnitRateCard = {
  koId: string;
  code: string | null;
  vendor: string | null;
  gstPct: number;
  lines: KnitRateLine[];
  /** A Knitting Order (0858), or a dyeing / finishing process order (0863). */
  kind: "knitting" | "process";
  res: KnitRateRe[];
  totalVariance: number;
  unbudgetedCount: number;
  targetPct: number;
  /** Why the operator says the rate is more than budget (0932, `process_orders.budget_reason`). */
  reason: string | null;
};

type SummaryLine = {
  fabric_name: string | null;
  category_name: string | null;
  gsm: number | string | null;
  sales_order_id: string | null;
  re_no: string | null;
  programmed_kg: number | string | null;
  basic_rate: number | string | null;
  net_rate: number | string | null;
  budget_rate: number | string | null;
};
type Summary = { order_id: string; code: string | null; vendor_name: string | null; gst_rate_pct: number | string | null; lines: SummaryLine[] | null };

const num = (v: unknown) => (v == null || v === "" ? 0 : Number(v));
const numN = (v: unknown) => (v == null || v === "" ? null : Number(v));
const r2 = (n: number) => Math.round(n * 100) / 100;
const r4 = (n: number) => Math.round(n * 10000) / 10000;

/** The RE's latest APPROVED budget, and whether it also covers other REs. */
async function approvedBudgetOf(reId: string): Promise<{ budgetId: string; shared: boolean } | null> {
  const s = await createClient();
  const { data: docs, error: dErr } = await s.from("garment_order_amendments").select("id").eq("sales_order_id", reId);
  if (dErr) throw new Error(dErr.message);
  const docIds = (docs ?? []).map((d) => d.id as string);
  if (!docIds.length) return null;
  const { data, error } = await s
    .from("order_budget_orders")
    .select("budget_id, budget:order_budgets!budget_id(id, status, created_at)")
    .in("garment_order_id", docIds);
  if (error) throw new Error(error.message);
  type Row = { budget_id: string; budget: { id: string; status: string; created_at: string } | { id: string; status: string; created_at: string }[] | null };
  const approved = ((data ?? []) as unknown as Row[])
    .map((r) => (Array.isArray(r.budget) ? r.budget[0] : r.budget))
    .filter((b): b is { id: string; status: string; created_at: string } => !!b && b.status === "approved")
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const latest = approved[0];
  if (!latest) return null;
  const { data: others, error: oErr } = await s
    .from("order_budget_orders")
    .select("garment_order_id, goa:garment_order_amendments!garment_order_id(sales_order_id)")
    .eq("budget_id", latest.id);
  if (oErr) throw new Error(oErr.message);
  type O = { goa: { sales_order_id: string | null } | { sales_order_id: string | null }[] | null };
  const res = new Set(
    ((others ?? []) as unknown as O[]).map((o) => (Array.isArray(o.goa) ? o.goa[0] : o.goa)?.sales_order_id).filter(Boolean),
  );
  return { budgetId: latest.id, shared: res.size > 1 };
}

async function reMargin(reId: string, reNo: string | null, variance: number): Promise<KnitRateRe> {
  const base: KnitRateRe = { reId, reNo, variance, sales: null, profit: null, marginPct: null, newProfit: null, newMarginPct: null, sharedBudget: false, note: null };
  try {
    const found = await approvedBudgetOf(reId);
    if (!found) return { ...base, note: "No approved budget — the margin cannot be computed" };
    const budget = await getOrderBudget(found.budgetId);
    if (!budget) return { ...base, note: "The approved budget could not be read" };
    const pair = await breakdownOfBudget(budget);
    if (!pair.ok) return { ...base, note: pair.refused };
    const { sales, profit } = pair.current;
    if (isRefusal(sales) || isRefusal(profit) || !(sales > 0)) {
      return { ...base, sharedBudget: found.shared, note: "The budget's sales or profit could not be worked out" };
    }
    const newProfit = r2(profit - variance);
    return {
      ...base,
      sharedBudget: found.shared,
      sales: r2(sales),
      profit: r2(profit),
      marginPct: r2((profit / sales) * 100),
      newProfit,
      newMarginPct: r2((newProfit / sales) * 100),
      note: found.shared ? "This budget covers several orders — the margin shown is the whole budget's" : null,
    };
  } catch (e) {
    return { ...base, note: e instanceof Error ? e.message : "The budget could not be read" };
  }
}

/**
 * `rpc` picks the order kind: `knitting_rate_approval_summary` (0858) for a Knitting Order,
 * `process_rate_approval_summary` (0863) for a dyeing / finishing process order — the same json
 * shape, so one loader and one sheet serve both.
 */
export async function loadKnitRateCards(
  koIds: string[],
  rpc: "knitting_rate_approval_summary" | "process_rate_approval_summary" = "knitting_rate_approval_summary",
): Promise<Record<string, KnitRateCard>> {
  const ids = [...new Set(koIds)];
  if (!ids.length) return {};
  const s = await createClient();
  const out: Record<string, KnitRateCard> = {};
  // 0932: the operator's "more than budget" reason, read once for every card.
  const { data: reasonRows } = await s.from("process_orders").select("id, budget_reason").in("id", ids);
  const reasonOf = new Map(((reasonRows ?? []) as { id: string; budget_reason: string | null }[]).map((r) => [r.id, r.budget_reason]));
  await Promise.all(
    ids.map(async (koId) => {
      const { data, error } = await s.rpc(rpc, { p_order_id: koId });
      if (error || !data) return;
      const sum = data as Summary;
      const lines: KnitRateLine[] = (sum.lines ?? []).map((l) => {
        const kg = num(l.programmed_kg);
        const net = r4(num(l.net_rate));
        const budget = numN(l.budget_rate);
        const diff = budget == null ? null : r4(net - budget);
        return {
          fabric: l.fabric_name ?? "Fabric",
          category: l.category_name,
          gsm: numN(l.gsm),
          reId: l.sales_order_id,
          reNo: l.re_no,
          kg,
          basic: num(l.basic_rate),
          net,
          budget,
          diff,
          variance: r2(diff == null ? kg * net : kg * diff),
        };
      });
      const byRe = new Map<string, { reNo: string | null; variance: number }>();
      for (const l of lines) {
        const k = l.reId ?? "";
        const t = byRe.get(k) ?? { reNo: l.reNo, variance: 0 };
        t.variance = r2(t.variance + l.variance);
        byRe.set(k, t);
      }
      const res = await Promise.all(
        [...byRe.entries()].map(([reId, t]) =>
          reId ? reMargin(reId, t.reNo, t.variance) : Promise.resolve<KnitRateRe>({ reId: null, reNo: null, variance: t.variance, sales: null, profit: null, marginPct: null, newProfit: null, newMarginPct: null, sharedBudget: false, note: "No RE on these lines" }),
        ),
      );
      out[koId] = {
        koId,
        code: sum.code,
        vendor: sum.vendor_name,
        gstPct: num(sum.gst_rate_pct),
        lines,
        res,
        kind: rpc === "process_rate_approval_summary" ? "process" : "knitting",
        totalVariance: r2(lines.reduce((t, l) => t + l.variance, 0)),
        unbudgetedCount: lines.filter((l) => l.budget == null).length,
        targetPct: MARGIN_TARGET_PCT,
        reason: reasonOf.get(koId) ?? null,
      };
    }),
  );
  return out;
}
