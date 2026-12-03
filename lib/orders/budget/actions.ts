"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { can, getAppUser } from "@/lib/auth/server";
import { writeAudit } from "@/lib/audit";
import {
  bomRefusalOf,
  budgetReopenInput,
  canReopen,
  canTransition,
  orderBudgetInput,
  type BudgetLine,
  type BudgetReopenInput,
  type BudgetStatus,
  type CopyableBudget,
  type OrderBudget,
  type OrderBudgetInput,
} from "./types";
import { sampleBaselineOf } from "@/lib/orders/sample-link/baseline";
import { coverOf, orderCover } from "@/lib/orders/amendments/style-gallery";
import type { SampleComparison } from "@/lib/orders/sample-link/baseline-calc";
import {
  budgetFiguresOf,
  fabricProcessBreakdown,
  getOrderBudget,
  pullCostLines,
  type FabricProcessGroup,
  type PulledCostLine,
} from "./service";
import { isRefusal } from "./totals";
import { mergePulled, pullMergeIsEmpty, pullMergeSize } from "./pull-merge";
import type { RateHistoryBudget } from "./copy-from";
import { budgetBaseline, kpisToJson } from "./amendment";
import { startApproval } from "@/lib/approvals/actions";
import { WORKFLOWS } from "@/lib/approvals/workflows";
import { listFabricBomTasks } from "@/lib/orders/fabric-bom/service";
import { listMaterialBomTasks } from "@/lib/orders/material-bom-amendment/service";
import { bomStatusText } from "@/lib/orders/bom-status";
import { amendmentTypesLabel, marginDelta } from "@/lib/orders/amendments/amendment-entry";
import { amendmentSubmitProblem } from "@/lib/orders/amendments/submit-gate";
import { taSubmitProblem } from "@/lib/orders/ta-hub/submit-gate";
import { budgetAmendmentScopeOf } from "./lock";
import { budgetOverrideCommitOf, saveUnderOverride, type OverrideSave } from "@/lib/orders/overrides/commit";
import { budgetScopeProblem, type BudgetScopeLine } from "./amendment-scope";

type Result = { ok: true; id?: string } | { ok: false; error: string };

function fail(msg: string): Result {
  return { ok: false, error: msg };
}

function rev(): void {
  revalidatePath("/orders/budgets");
  revalidatePath("/orders/budget-approval");
  revalidatePath("/orders/setup");
  /* The decision changes two screens, and the other one is the approver's queue
     (AGENTS.md has no rule for this; the engine does). */
  revalidatePath("/approvals");
}

const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

// ---------------------------------------------------------------------------
// Writing the document
// ---------------------------------------------------------------------------

function headerOnly(data: OrderBudgetInput) {
  return {
    budget_date: data.budget_date,
    description: clean(data.description),
    currency_code: clean(data.currency_code),
    exchange_rate: data.exchange_rate,
    remark: clean(data.remark),
  };
}

async function writeChildren(
  s: Awaited<ReturnType<typeof createClient>>,
  budgetId: string,
  data: OrderBudgetInput,
): Promise<Result> {
  for (const t of ["order_budget_lines", "order_budget_orders"]) {
    const { error } = await s.from(t).delete().eq("budget_id", budgetId);
    if (error) return fail(error.message);
  }

  const orders = data.orders.map((o, i) => ({
    budget_id: budgetId,
    garment_order_id: o.garment_order_id,
    sno: i + 1,
    sales_value: o.sales_value,
    // `chk_obo_value_or_reason` (0428) requires exactly one of the two. An order
    // that could not be valued and carries no reason would violate it, so the
    // fallback sentence is here rather than left to the caller — the screen
    // always sends one, and `lib/data-io` would not.
    sales_refusal:
      o.sales_value == null ? (clean(o.sales_refusal) ?? "this order has no value yet") : null,
  }));

  const { error: ordErr } = await s.from("order_budget_orders").insert(orders);
  if (ordErr) return fail(ordErr.message);

  const lines = lineRowsOf(data).map((l) => ({ budget_id: budgetId, ...l }));

  if (lines.length) {
    const { error } = await s.from("order_budget_lines").insert(lines);
    if (error) return fail(error.message);
  }
  return { ok: true };
}

/**
 * THE ROWS A SAVE WRITES — one mapping, read by the write above and by the
 * Order Budget module rule (0619), so the scope check judges exactly what is
 * about to be stored.
 */
function lineRowsOf(data: OrderBudgetInput) {
  return data.lines.map((l, i) => ({
    sno: i + 1,
    source: l.source,
    garment_order_id: l.garment_order_id ?? null,
    item_id: l.item_id ?? null,
    description: clean(l.description),
    qty: l.qty ?? null,
    uom_id: l.uom_id ?? null,
    rate: l.rate ?? null,
    notes: clean(l.notes),
    // 0572. `currency_code` / `ex_rate` arrive already paired, and INR already
    // folded to null, by `budgetLineInput` — `chk_obl_currency_pair` is the
    // same rule underneath.
    specification: clean(l.specification),
    currency_code: l.currency_code ?? null,
    ex_rate: l.currency_code ? (l.ex_rate ?? null) : null,
    is_foc: l.is_foc,
    is_import: l.is_import,
    // 0573 — Process Rates. A blank multiplier is stored NULL, which is 1.
    process_id: l.process_id ?? null,
    basis: l.basis ?? null,
    combo: clean(l.combo),
    rate_type: l.rate_type,
    no_of_pcs: l.no_of_pcs ?? null,
    no_of_units: l.no_of_units ?? null,
    style_ref_no: clean(l.style_ref_no),
    component_id: l.component_id ?? null,
    // 0915 — the sub-process a Fabric Process line was pulled for.
    sub_category_id: l.sub_category_id ?? null,
    // 0771 — the CMT breakup. `rate` above is already its sum (the schema's
    // transform), which is what `chk_obl_cmt_ops` requires.
    cmt_ops: l.cmt_ops ?? null,
    // 0575 — the Expense / Income Head.
    cost_head_id: l.cost_head_id ?? null,
    // 0590 — the yarn stage.
    stage_id: l.stage_id ?? null,
    // 0591 — pulled from a BOM (item / qty / unit are the BOM's).
    from_bom: l.from_bom,
  }));
}

/**
 * THE ORDER BUDGET MODULE RULE (0619, doc/order/amenment update.md §2): while
 * an order of this budget is under an amendment that did not pick Order
 * Budget, the budget's own heads and its approved rates stay as approved. The
 * budget is not trigger-locked, so this is the guard, not a courtesy.
 */
async function refuseOutOfBudgetScope(
  orderIds: readonly string[],
  lines: readonly BudgetScopeLine[],
  header: { currency_code?: string | null; exchange_rate?: number | string | null },
): Promise<Result | null> {
  let scope;
  try {
    scope = await budgetAmendmentScopeOf(orderIds);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not read the open amendment");
  }
  if (!scope) return null;
  const why = budgetScopeProblem({
    entryNo: scope.entryNo,
    baseline: scope.baselineLines,
    baselineHeader: scope.baselineHeader,
    next: lines,
    nextHeader: header,
  });
  return why ? fail(why) : null;
}

/**
 * The screen's half: which amendment governs this budget, and its approved
 * lines — so the cells the rule refuses are read-only before Save is pressed.
 * Null when nothing restricts it.
 */
export async function loadBudgetAmendmentScope(orderIds: string[]): Promise<
  | { ok: true; scope: { entryNo: string | null; baselineLines: BudgetScopeLine[] } | null }
  | { ok: false; error: string }
> {
  if (!(await can("orders", "view"))) return { ok: false, error: "Forbidden" };
  try {
    const scope = await budgetAmendmentScopeOf(orderIds);
    return { ok: true, scope: scope ? { entryNo: scope.entryNo, baselineLines: scope.baselineLines } : null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not read the open amendment" };
  }
}

/**
 * THE PREREQUISITE GATE (user 2026-09-19): every order on a budget has a SAVED
 * Fabric BOM and a SAVED Material BOM. The picker hides the others; this is the
 * half a stale tab, a second window and a crafted post still have to pass, the
 * same split as the duplicate-name guard.
 *
 * Returns the refusal naming every order that fails, or null.
 */
async function refuseUnreadyOrders(
  s: Awaited<ReturnType<typeof createClient>>,
  orderIds: readonly string[],
): Promise<Result | null> {
  if (orderIds.length === 0) return null;
  const ids = [...orderIds];
  const [fab, mat, named] = await Promise.all([
    s.from("order_fabric_boms").select("garment_order_id").eq("is_draft", false).in("garment_order_id", ids),
    s.from("material_bom_amendments").select("garment_order_id").eq("is_draft", false).in("garment_order_id", ids),
    s
      .from("garment_order_amendments")
      .select("id, code, sales_order:sales_orders(order_number)")
      .in("id", ids),
  ]);
  // A FAILED READ REFUSES. Passing on an error would open the gate on a query
  // that never ran.
  for (const r of [fab, mat, named]) if (r.error) return fail(`Could not check the orders' BOMs: ${r.error.message}`);
  const has = (rows: unknown[] | null) =>
    new Set(((rows ?? []) as { garment_order_id: string }[]).map((r) => r.garment_order_id));
  const fabric = has(fab.data);
  const material = has(mat.data);
  const label = new Map(
    ((named.data ?? []) as unknown as { id: string; code: string | null; sales_order: { order_number: string | null } | null }[]).map(
      (o) => [o.id, o.sales_order?.order_number ?? o.code ?? "an order"],
    ),
  );
  const refused = ids.flatMap((id) => {
    const why = bomRefusalOf(fabric.has(id), material.has(id));
    return why ? [`${label.get(id) ?? "an order"}: ${why}`] : [];
  });
  if (refused.length > 0) return fail(`Save both BOMs before budgeting — ${refused.join("; ")}`);

  /**
   * THE FRESHNESS GATE (doc/order/amedment.md §3–§4; plan 5.1). `mergePulled`
   * below compares the budget to the BOMs — and the BOMs to NOTHING. A Fabric
   * BOM computed for the pre-amendment quantities agrees with a budget pulled
   * from it, so an amended order could be re-approved on old figures with a
   * clean zero variance: acceptance criterion 4 failing silently, which is the
   * worst way for it to fail. `bomStatusOf` already answers "the order moved
   * under this BOM" (`recalculate`, from `computed_basis_hash`) for the queue
   * and the order list; here it is only ASKED. Nothing new is computed.
   *
   * `unresolved` (a BOM saved before the hash existed) is NOT refused: there is
   * nothing to compare, and claiming it moved would be as much of a guess as
   * claiming it did not.
   */
  const [fabTasks, matTasks] = await Promise.all([listFabricBomTasks(), listMaterialBomTasks()]);
  const stale = ids.flatMap((id) => {
    const out: string[] = [];
    const f = fabTasks.find((t) => t.id === id);
    const m = matTasks.find((t) => t.id === id);
    if (f?.status === "recalculate") out.push(`${label.get(id) ?? "an order"}: the Fabric Plan reads ${bomStatusText(f.status)} — the order moved since it was computed`);
    if (m?.status === "recalculate") out.push(`${label.get(id) ?? "an order"}: the Accessories Plan reads ${bomStatusText(m.status)} — the order moved since it was computed`);
    return out;
  });
  return stale.length === 0
    ? null
    : fail(`Recalculate before sending this for approval — ${stale.join("; ")}. Open the document and save it, then open this budget again — it updates from the BOMs by itself`);
}

/**
 * THE AMENDMENT THIS BUDGET REVISES, if any (0604 · 0616) — for the approval
 * run's context and the MD's notification (doc/order/amedment.md §5). The open
 * entry on any of the budget's orders, with the margin the approved baseline
 * recorded and the margin the summary now proposes. Read, never computed: both
 * margins are stored `budgetKpis`.
 */
async function amendmentContextOf(
  s: Awaited<ReturnType<typeof createClient>>,
  orderIds: readonly string[],
  submitted: ReturnType<typeof kpisToJson>,
): Promise<Record<string, unknown> | null> {
  if (orderIds.length === 0) return null;
  const { data, error } = await s
    .from("order_budget_revisions")
    .select(
      "id, entry_no, source, amendment_type, amendment_types, reason, baseline, " +
        "order:garment_order_amendments!garment_order_id(id, code, customer:customers(name), sales_order:sales_orders(order_number))",
    )
    .in("garment_order_id", [...orderIds])
    .eq("outcome", "open")
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  type Row = {
    id: string;
    entry_no: string | null;
    source: string;
    amendment_type: string;
    amendment_types: string[] | null;
    reason: string;
    baseline: { kpis?: unknown } | null;
    order: {
      id: string;
      code: string | null;
      customer: { name: string | null } | { name: string | null }[] | null;
      sales_order: { order_number: string | null } | { order_number: string | null }[] | null;
    } | null;
  };
  const r = data as unknown as Row;
  const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));
  const types = r.amendment_types?.length ? r.amendment_types : [r.amendment_type];
  const m = marginDelta({ baselineKpis: r.baseline?.kpis, submittedKpis: submitted });
  const num = (v: unknown) => (typeof v === "number" ? v : null);
  return {
    event: "ORDER_AMENDMENT_RAISED",
    entry_id: r.id,
    entry_no: r.entry_no,
    order_id: r.order?.id ?? null,
    order_ref: one(r.order?.sales_order)?.order_number ?? r.order?.code ?? null,
    customer_name: one(r.order?.customer)?.name ?? null,
    origin: r.source === "customer" ? "BY_CUSTOMER" : "BY_US",
    types,
    types_label: amendmentTypesLabel(types),
    remarks: r.reason,
    original_margin_pct: num(m.original),
    amended_margin_pct: num(m.amended),
    margin_delta_pct: num(m.delta),
    action_required: num(m.delta) != null && (m.delta as number) < 0 ? "MD_APPROVAL_GATED" : "APPROVAL",
  };
}

/**
 * A cost line must belong to an order ON THE BUDGET, or to none (a whole-group
 * overhead). A line keyed to an order that was removed would be costed into the
 * totals of an order the budget no longer sells, so it is refused rather than
 * saved.
 */
function refuseOrphanLines(data: OrderBudgetInput): Result | null {
  const onBudget = new Set(data.orders.map((o) => o.garment_order_id));
  const orphans = data.lines.filter((l) => l.garment_order_id && !onBudget.has(l.garment_order_id));
  return orphans.length === 0
    ? null
    : fail(
        `${orphans.length} cost line${orphans.length === 1 ? " belongs" : "s belong"} to an order no longer on this budget — remove ${orphans.length === 1 ? "it" : "them"}, or add the order back`,
      );
}

/**
 * A budget may only be edited while it is the operator's.
 *
 * ONE CHECK, READ BEFORE EVERY WRITE. A submitted budget sitting in the
 * approver's queue must not move under them, and an approved one is the document
 * purchase is acting on — editing it would move a ceiling under a PO that had
 * already been placed. The screen disables its footer, and this is the half that
 * a stale tab, a second window and `lib/data-io` all still have to pass.
 */
async function assertEditable(
  s: Awaited<ReturnType<typeof createClient>>,
  id: string,
  /** 0653: an APPROVED budget is editable under the caller's open
   *  `order_budget` override commit. Only the update passes this — an
   *  override never deletes a budget. */
  allowOverride = false,
): Promise<Result> {
  const { data } = await s.from("order_budgets").select("status").eq("id", id).maybeSingle();
  if (!data) return fail("That budget no longer exists");
  const status = data.status as BudgetStatus;
  if (status === "draft" || status === "rejected") return { ok: true };
  if (status === "approved" && allowOverride && (await budgetOverrideCommitOf(id))) return { ok: true };
  return fail(
    status === "submitted"
      ? "This budget is with the approver — it cannot be changed until it comes back"
      : "An approved budget cannot be changed. Raise a new one to revise it",
  );
}

export async function createOrderBudget(data: OrderBudgetInput): Promise<Result> {
  if (!(await can("orders", "create"))) return fail("Forbidden");
  const p = orderBudgetInput.safeParse(data);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Validation failed");
  const orphan = refuseOrphanLines(p.data);
  if (orphan) return orphan;

  const s = await createClient();
  const unready = await refuseUnreadyOrders(s, p.data.orders.map((o) => o.garment_order_id));
  if (unready) return unready;
  const { data: created, error } = await s
    .from("order_budgets")
    .insert(headerOnly(p.data))
    .select("id")
    .single();
  if (error || !created) return fail(error?.message ?? "Failed to create the budget");

  const childRes = await writeChildren(s, created.id, p.data);
  if (!childRes.ok) return childRes;

  await writeAudit({
    action: "order_budget.created",
    entityType: "order_budget",
    entityId: created.id,
  });
  rev();
  return { ok: true, id: created.id };
}

/**
 * Save a budget. With `override` (0653) the save runs inside a permission-
 * override commit, opened on one of the budget's orders: an APPROVED budget
 * becomes editable (`assertEditable` finds the commit), its lines pass the
 * budget lock trigger and are logged, the header edit is logged by 0653's
 * header trigger, and the budget stays APPROVED — no revision, no MD (R-6).
 */
export async function updateOrderBudget(
  id: string,
  data: OrderBudgetInput,
  override?: OverrideSave,
): Promise<Result> {
  if (!override) return saveOrderBudget(id, data, false);
  const s = await createClient();
  const { data: link, error } = await s
    .from("order_budget_orders")
    .select("garment_order_id")
    .eq("budget_id", id)
    .limit(1)
    .maybeSingle();
  if (error) return fail(`Could not read the budget's orders: ${error.message}`);
  const orderId = (link as { garment_order_id: string | null } | null)?.garment_order_id;
  if (!orderId) return fail("This budget covers no order — there is no approval lock to override.");
  return saveUnderOverride(orderId, override, () => saveOrderBudget(id, data, true));
}

async function saveOrderBudget(id: string, data: OrderBudgetInput, underOverride: boolean): Promise<Result> {
  if (!(await can("orders", "edit"))) return fail("Forbidden");
  const p = orderBudgetInput.safeParse(data);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Validation failed");

  const orphan = refuseOrphanLines(p.data);
  if (orphan) return orphan;

  const s = await createClient();
  const guard = await assertEditable(s, id, underOverride);
  if (!guard.ok) return guard;
  const unready = await refuseUnreadyOrders(s, p.data.orders.map((o) => o.garment_order_id));
  if (unready) return unready;
  const outOfScope = await refuseOutOfBudgetScope(
    p.data.orders.map((o) => o.garment_order_id),
    lineRowsOf(p.data),
    headerOnly(p.data),
  );
  if (outOfScope) return outOfScope;

  const { error } = await s.from("order_budgets").update(headerOnly(p.data)).eq("id", id);
  if (error) return fail(error.message);

  const childRes = await writeChildren(s, id, p.data);
  if (!childRes.ok) return childRes;

  await writeAudit({ action: "order_budget.updated", entityType: "order_budget", entityId: id });
  rev();
  return { ok: true, id };
}

export async function deleteOrderBudget(id: string): Promise<Result> {
  if (!(await can("orders", "delete"))) return fail("Forbidden");
  const s = await createClient();
  const guard = await assertEditable(s, id);
  if (!guard.ok) return guard;
  /* A ONCE-APPROVED BUDGET KEEPS ITS HISTORY (0576) — see `canDeleteBudget`.
     Said here, with the count, before the database's own refusal would say it
     mid-delete. */
  const { count, error: revErr } = await s
    .from("order_budget_revisions")
    .select("id", { count: "exact", head: true })
    .eq("budget_id", id);
  if (revErr) return fail(revErr.message);
  if ((count ?? 0) > 0) {
    return fail(
      `This budget has an approved history (${count} revision${count === 1 ? "" : "s"}) and cannot be deleted — keep it, or reopen and revise it.`,
    );
  }
  const { error } = await s.from("order_budgets").delete().eq("id", id); // children cascade
  if (error) return fail(error.message);
  rev();
  return { ok: true };
}

// ---------------------------------------------------------------------------
// The workflow — step 6
// ---------------------------------------------------------------------------

async function readStatus(
  s: Awaited<ReturnType<typeof createClient>>,
  id: string,
): Promise<BudgetStatus | null> {
  const { data } = await s.from("order_budgets").select("status").eq("id", id).maybeSingle();
  return (data?.status as BudgetStatus | undefined) ?? null;
}

/** Send a draft to the approver. Gated on `edit` — submitting is the author's
 *  act, not the approver's. */
export async function submitBudget(id: string): Promise<Result> {
  if (!(await can("orders", "edit"))) return fail("Forbidden");
  const s = await createClient();

  const from = await readStatus(s, id);
  if (!from) return fail("That budget no longer exists");
  if (!canTransition(from, "submitted")) {
    // NAMES THE STATE IT IS IN. "Cannot submit" leaves the operator staring at a
    // button; "already with the approver" tells them what happened — usually a
    // second click, or a second tab.
    return fail(`This budget is ${from === "submitted" ? "already with the approver" : from}`);
  }

  // A BUDGET WITH NO LINES IS NOT A BUDGET. Checked here and not only on screen,
  // because "submitted" is what puts it in front of someone else.
  //
  // `source, qty, rate` rather than `id`, because the same read now feeds the
  // approval context below — a second query for the same rows would be a second
  // chance for the two to disagree about what this budget is worth.
  //
  // THE SUMMARY THE APPROVER APPROVES AGAINST (0576, doc §4.2) is computed
  // here, from the stored budget, by `budgetFiguresOf` — the SAME assembler
  // the screen calls (`./figures`), so the KPIs the MD reads are, figure for
  // figure, what the merchandiser saw. It is stored on the row
  // (`submitted_summary`) in the same write as the status, and handed to the
  // approval run as its context below.
  let budget: Awaited<ReturnType<typeof getOrderBudget>>;
  let figures: Awaited<ReturnType<typeof budgetFiguresOf>>;
  try {
    budget = await getOrderBudget(id);
    if (!budget) return fail("That budget no longer exists");
    if (budget.lines.length === 0) return fail("Add at least one cost line before submitting");
    figures = await budgetFiguresOf(budget);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "The budget's figures could not be worked out");
  }
  /* THE BUDGET SENT FOR APPROVAL IS THE BOMs' CURRENT ANSWER (0591). A pulled
     line's quantity is read-only on the screen, so it is only right while it
     still matches the BOM. The screen refreshes a draft as it opens; this is the
     half a stale tab cannot skip. The same `mergePulled` the screen applies,
     run against the STORED lines: anything it would change (a moved quantity, a
     new BOM line, a stale one, a re-fit fabric process) refuses the submit. */
  const orderIds = budget.orders.map((o) => o.garment_order_id);
  /* THE FOUR GATES BELOW ARE READS, AND NONE READS ANOTHER'S ANSWER — so they
     run as one round (client 2026-09-24, "Send to MD takes time"). Each one is
     still ANSWERED in the order it always was: the first refusal in this list
     is the one the operator is told, exactly as when they ran serially.
     A thrown gate is caught into its own sentence, so one failure cannot
     reject the whole round with the wrong message. */
  const caught = <T,>(p: Promise<T>, fallback: string) =>
    p.then(
      (value) => ({ ok: true as const, value }),
      (e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : fallback }),
    );
  const [unready, outOfScope, moduleCheck, pulled, taCheck] = await Promise.all([
    refuseUnreadyOrders(s, orderIds),
    /* THE AMENDMENT'S MODULE RULES (0619, spec §2 rule 2): Order Entry's style
       quantities re-verified from the stored order, the Fabric BOM recalculated
       since the entry opened, and — when Order Budget was not picked — the
       budget's own heads and approved rates as approved. */
    refuseOutOfBudgetScope(orderIds, budget.lines as BudgetScopeLine[], {
      currency_code: budget.currency_code ?? null,
      exchange_rate: budget.exchange_rate ?? null,
    }),
    caught(amendmentSubmitProblem(orderIds), "Could not check the amendment's modules"),
    caught(pullCostLines(orderIds), "The BOMs could not be read to check this budget"),
    /* NO BUDGET WITHOUT ITS ORDER'S T&A (user 2026-11-25, T&A Hub). */
    caught(taSubmitProblem(orderIds), "Could not check the orders' T&A"),
  ]);
  if (unready) return unready;
  if (outOfScope) return outOfScope;
  if (!moduleCheck.ok) return fail(moduleCheck.error);
  if (moduleCheck.value) return fail(moduleCheck.value);
  if (!taCheck.ok) return fail(taCheck.error);
  if (taCheck.value) return fail(taCheck.value);
  if (!pulled.ok) return fail(pulled.error);
  {
    const drift = mergePulled(
      budget.lines.map((l) => ({ ...l, key: l.id, qty: l.qty == null ? null : Number(l.qty) })),
      pulled.value.lines,
    );
    if (!pullMergeIsEmpty(drift)) {
      const n = pullMergeSize(drift);
      return fail(
        `The BOMs have changed since this budget was saved (${n} line${n === 1 ? "" : "s"}) — open it again (it updates from the BOMs by itself), check it and Save, then send`,
      );
    }
  }

  const { totals } = figures;
  const summary = kpisToJson(figures.kpis);
  const amendment = await amendmentContextOf(s, orderIds, summary);

  /* THE SNAPSHOT IS REWRITTEN FROM THE SAME FACTS. The approval screen values
     the orders from `order_budget_orders.sales_value` (the approver sees what
     was submitted, 0428), and that snapshot was taken at the last SAVE — an
     order re-priced between save and submit would otherwise give the approver
     one total and the stored summary another. Written while the budget is
     still draft, before the status moves (0576 freezes it once approved). */
  const byOrder = new Map(figures.facts.map((o) => [o.id, o] as const));
  // One row per order, each its own row — written as one round, not one by one.
  const [snaps, appUser] = await Promise.all([
    Promise.all(
      budget.orders.flatMap((o) => {
        const f = byOrder.get(o.garment_order_id);
        if (!f) return [];
        return [
          s
            .from("order_budget_orders")
            .update({
              sales_value: f.sales_value,
              // `chk_obo_value_or_reason` (0428): exactly one of the two.
              sales_refusal: f.sales_value == null ? (f.sales_refusal ?? "this order has no value yet") : null,
            })
            .eq("id", o.id),
        ];
      }),
    ),
    getAppUser(),
  ]);
  const snapErr = snaps.find((r) => r.error)?.error;
  if (snapErr) return fail(snapErr.message);

  const { error } = await s
    .from("order_budgets")
    .update({
      status: "submitted",
      submitted_at: new Date().toISOString(),
      submitted_by: appUser?.id ?? null,
      submitted_summary: summary,
    })
    .eq("id", id);
  if (error) return fail(error.message);

  /**
   * START THE APPROVAL RUN — the first of the engine's two seams (0500–0505).
   *
   * ## IN THE SAME ACTION AS THE STATUS WRITE, DELIBERATELY
   *
   * "Submitted" MEANS "in front of an approver". A budget that reached
   * `submitted` with no run is in nobody's queue and nobody is being asked —
   * the stranded-document failure the whole engine exists to prevent, arriving
   * through the one door the engine cannot guard.
   *
   * ## SO A FAILURE HERE ROLLS THE STATUS BACK
   *
   * There is no transaction across two PostgREST calls, so the rollback is
   * written by hand. Leaving the budget `submitted` after a failed start would
   * be exactly that stranded document, and it would be invisible: the operator
   * saw a success toast, the list says submitted, and no queue holds it.
   * Putting it back to `draft` returns the operator to a state they can act on
   * — press Submit again — which is the only honest outcome.
   *
   * `no_flow` is NOT swallowed. 0503 seeds a catch-all per workflow so it should
   * be unreachable; if it ever fires, the budget goes back to draft and the
   * message names the cause rather than the document quietly sitting still.
   */
  const started = await startApproval({
    workflowKey: WORKFLOWS.order_budget.key,
    subjectTable: WORKFLOWS.order_budget.subjectTable,
    subjectId: id,
    /* EVERY KEY A FLOW MIGHT TEST, passed whether or not one tests it today. A
       MISSING key does not match — it falls through to the catch-all rather than
       mis-routing — so the cost of sending an unused key is nothing, and the
       cost of omitting one is a flow that silently never fires. */
    context: {
      /* A cost that REFUSES (a pending percent line, 0575) goes as null, not
         as a number: a flow testing `total_cost > X` must not match on a
         partial sum. The refusal's sentence is in `kpis`. */
      total_cost: isRefusal(totals.cost) ? null : totals.cost,
      currency_code: budget.currency_code ?? null,
      unpriced_lines: totals.unpriced.length,
      /* THE §4.2 SUMMARY — what the approval notification shows and what
         `submitted_summary` stores. The same JSON, so the push, the queue and
         the stored record cannot disagree. */
      kpis: summary,
      /* THE AMENDMENT (spec §5's payload): the entry, who asked, the two
         margins and their delta. A flow may route on `amendment.margin_delta_pct`
         (data, not code); the push reads it for the MD's sentence. Absent on a
         first-time budget. */
      ...(amendment ? { amendment } : {}),
    },
    /* The unit narrows WHO holds the approving role (0500). A budget with no
       location falls back to every holder of the role, which is right: an
       unscoped document is not one unit's business. */
    scope: budget.location_id ? { location_id: budget.location_id } : {},
  });

  if (!started.ok) {
    await s
      .from("order_budgets")
      .update({ status: "draft", submitted_at: null, submitted_by: null, submitted_summary: null })
      .eq("id", id);
    return fail(`Submitted, but no approval could be started — ${started.error}`);
  }

  /* THE AMENDED FIGURES, KEPT ON THE ENTRY (0619, spec §2 rule 2: "Order
     Budget re-calculates profit margin deltas against the baseline"). A
     reject reverts the budget to V0, and the register must still say what
     the MD refused. A failure here does not undo the submit — the run is
     live — so it is logged, and the register falls back to the budget's own
     submitted summary while the entry is open. */
  if (amendment) {
    const { error: recErr } = await s.rpc("order_amendment_record_submission", { p_budget: id, p_kpis: summary });
    if (recErr) console.error("[budget] recording the amendment's submitted figures:", recErr.message);
  }

  await writeAudit({ action: "order_budget.submitted", entityType: "order_budget", entityId: id });
  rev();
  return { ok: true, id };
}

/**
 * Approve or reject.
 *
 * ## GATED ON `orders:approve`, WHICH NOTHING ELSE IN THIS REPO USES
 *
 * `lib/auth/types.ts` has declared the action since 0001 and every workflow
 * built since has gated on `edit` instead. A merchandiser who may edit a budget
 * is not thereby a person who may approve one, and `edit` grants approval to
 * everybody who can type in the document. 0428 seeds the permission row — the
 * policy would otherwise match nobody, forever, with the button simply dead.
 *
 * ## AN ORDER MAY BE IN ONLY ONE APPROVED BUDGET
 *
 * Two approved budgets covering one order means two cost ceilings downstream in
 * purchase. 0428 explains why this is not a unique index (the status is on the
 * parent and the order on the child, so a partial index cannot see the
 * condition) and puts the guard here. It NAMES the other budget: "already
 * budgeted" without saying where is a dead end.
 */
export async function decideBudget(
  id: string,
  decision: "approved" | "rejected",
  remark: string | null,
): Promise<Result> {
  if (!(await can("orders", "approve"))) {
    return fail("You do not have permission to approve budgets");
  }
  const s = await createClient();

  const from = await readStatus(s, id);
  if (!from) return fail("That budget no longer exists");
  if (!canTransition(from, decision)) {
    return fail(
      from === "draft"
        ? "This budget has not been submitted yet"
        : `This budget is already ${from}`,
    );
  }

  // A REJECTION MUST SAY WHY. An approval need not: "yes" is complete on its
  // own, and demanding a sentence for it trains people to type a full stop.
  if (decision === "rejected" && !remark?.trim()) {
    return fail("Say why this budget is being rejected");
  }

  /* NO REJECT ON A CONFIRMED ORDER (client directive 2026-11-20): once an order is confirmed
     (`re_status` approved, or amending under an open revision) its budget is REVISED, never
     rejected. This legacy path (budgets submitted before the approval engine) has no Revise; the
     run-based path's reject is turned into a revise by 0916's trigger. */
  if (decision === "rejected") {
    const { data: confirmed, error: cErr } = await s
      .from("order_budget_orders")
      .select("garment_order:garment_order_amendments!garment_order_id(re_status)")
      .eq("budget_id", id);
    if (cErr) return fail(`Could not read the budget's orders: ${cErr.message}`);
    type R = { garment_order: { re_status: string | null } | { re_status: string | null }[] | null };
    const isConfirmed = ((confirmed ?? []) as unknown as R[]).some((r) => {
      const g = Array.isArray(r.garment_order) ? r.garment_order[0] : r.garment_order;
      return g?.re_status === "approved" || g?.re_status === "amending";
    });
    if (isConfirmed) return fail("This order is confirmed — its budget cannot be rejected. Send it back to revise instead.");
  }

  if (decision === "approved") {
    const clash = await approvedClash(s, id);
    if (clash) return fail(clash);
  }

  const { error } = await s
    .from("order_budgets")
    .update({
      status: decision,
      decided_at: new Date().toISOString(),
      decided_by: (await getAppUser())?.id ?? null,
      decision_remark: clean(remark),
    })
    .eq("id", id);
  if (error) return fail(error.message);

  await writeAudit({
    action: `order_budget.${decision}`,
    entityType: "order_budget",
    entityId: id,
  });
  rev();
  return { ok: true, id };
}

/** Which order, and which budget already has it approved. Null when clear. */
async function approvedClash(
  s: Awaited<ReturnType<typeof createClient>>,
  id: string,
): Promise<string | null> {
  const { data: mine } = await s
    .from("order_budget_orders")
    .select("garment_order_id")
    .eq("budget_id", id);
  const ids = ((mine ?? []) as { garment_order_id: string }[]).map((r) => r.garment_order_id);
  if (ids.length === 0) return "This budget covers no orders";

  const { data: others } = await s
    .from("order_budget_orders")
    .select("garment_order_id, budget:order_budgets(id, code, status)")
    .in("garment_order_id", ids);

  type Row = {
    garment_order_id: string;
    budget: { id: string; code: string | null; status: string } | null;
  };
  const hit = ((others ?? []) as unknown as Row[]).find(
    (r) => r.budget && r.budget.id !== id && r.budget.status === "approved",
  );
  if (!hit) return null;

  const { data: order } = await s
    .from("garment_order_amendments")
    .select("code, sales_order:sales_orders(order_number)")
    .eq("id", hit.garment_order_id)
    .maybeSingle();
  type OrderRow = { code: string | null; sales_order: { order_number: string | null } | null };
  const o = order as unknown as OrderRow | null;
  const name = o?.sales_order?.order_number ?? o?.code ?? "one of these orders";

  return `${name} is already in approved budget ${hit.budget?.code ?? hit.budget?.id}. Remove it, or revise that budget instead`;
}

/**
 * Send a budget back to draft.
 *
 * ## TWO DIFFERENT ACTS BEHIND ONE BUTTON
 *
 * - A REJECTED budget goes back to its author to be reworked — the ordinary
 *   `canTransition` step, gated on `edit`: reworking it is the author's job, and
 *   the approver has already had their say.
 * - An APPROVED budget goes back only through the AMENDMENT PROTOCOL (0576):
 *   `protocol` is required (who asked, what kind of change, why), the action is
 *   gated on `orders:approve` (undoing an approval is the approver's act), and
 *   `reopen_order_budget()` records the revision — with the APPROVED BASELINE
 *   computed here — and moves the status in ONE transaction. That status
 *   change is what unlocks the budget's orders (0576's sync trigger).
 *
 * THE BASELINE IS COMPUTED ON THE SERVER, from the stored budget, by the same
 * assembler the screen uses (`budgetFiguresOf` → `./figures`) — never taken
 * from the client, whose copy could be stale or edited. The budget is frozen
 * while approved and its orders are locked, so the figures computed now ARE
 * the approved figures.
 */
export async function reopenBudget(
  id: string,
  protocol?: BudgetReopenInput,
): Promise<Result & { revisionNo?: number }> {
  const s = await createClient();

  const from = await readStatus(s, id);
  if (!from) return fail("That budget no longer exists");

  if (canReopen(from)) {
    if (!(await can("orders", "approve"))) {
      return fail("You do not have permission to reopen an approved budget");
    }
    const p = budgetReopenInput.safeParse(protocol ?? {});
    if (!p.success) return fail(p.error.issues[0]?.message ?? "Say why the budget is being reopened");

    let baseline: unknown;
    try {
      const budget = await getOrderBudget(id);
      if (!budget) return fail("That budget no longer exists");
      const figures = await budgetFiguresOf(budget);
      baseline = budgetBaseline({ kpis: figures.kpis, general: figures.general, lines: budget.lines });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "The approved figures could not be worked out");
    }

    const { data, error } = await s.rpc("reopen_order_budget", {
      p_budget_id: id,
      p_source: p.data.source,
      p_type: p.data.amendment_type,
      p_reason: p.data.reason,
      p_baseline: baseline,
    });
    if (error) return fail(error.message);
    const revisionNo = Number(data);

    await writeAudit({
      action: "order_budget.reopened",
      entityType: "order_budget",
      entityId: id,
    });
    rev();
    return { ok: true, id, revisionNo };
  }

  if (!(await can("orders", "edit"))) return fail("Forbidden");
  if (!canTransition(from, "draft")) {
    return fail(`A ${from} budget is already editable`);
  }

  const { error } = await s
    .from("order_budgets")
    // The decision is CLEARED, not kept as history — `chk_ob_decision_matches_status`
    // (0428) requires it, and the reason behind the constraint is that a draft
    // carrying the last approver's name reads as approved in every list that
    // shows the column. The audit log is where the history lives.
    .update({ status: "draft", decided_at: null, decided_by: null, decision_remark: null })
    .eq("id", id);
  if (error) return fail(error.message);

  await writeAudit({ action: "order_budget.reopened", entityType: "order_budget", entityId: id });
  rev();
  return { ok: true, id };
}

// ---------------------------------------------------------------------------
// Pulling the BOM costs
// ---------------------------------------------------------------------------

export type PullResult =
  | { ok: true; lines: PulledCostLine[]; skipped: number }
  | { ok: false; error: string };

/**
 * The Fabric and Material BOM requirements for the budget's orders.
 *
 * A SERVER ACTION rather than part of the form data: it depends on which orders
 * the operator has picked, which is state that only exists once the editor is
 * open.
 */
export async function loadCostLines(garmentOrderIds: string[]): Promise<PullResult> {
  if (!(await can("orders", "view"))) return { ok: false, error: "Forbidden" };
  if (garmentOrderIds.length === 0) {
    return { ok: false, error: "Add the garment orders first — the costs come from their BOMs" };
  }
  let pulled: Awaited<ReturnType<typeof pullCostLines>>;
  try {
    pulled = await pullCostLines(garmentOrderIds);
  } catch (e) {
    // A READ THAT FAILED IS SAID, not reported as "no recorded BOM yet" — the
    // sentence below that an empty result would otherwise produce.
    return { ok: false, error: e instanceof Error ? e.message : "The BOMs could not be read" };
  }
  const { lines, skipped } = pulled;
  if (lines.length === 0) {
    // EMPTY-AND-EXPLAIN, and the two cases send the operator to different
    // screens: nothing recorded at all, versus recorded but every figure
    // refused.
    return {
      ok: false,
      error:
        skipped > 0
          ? `Every BOM figure for these orders is unanswered (${skipped} lines) — open the BOMs and fix them`
          : "These orders have no recorded Fabric or Accessories Plan yet",
    };
  }
  return { ok: true, lines, skipped };
}

// ---------------------------------------------------------------------------
// Copy From — an earlier budget's lines as a starting point
// ---------------------------------------------------------------------------

/**
 * Every budget, labelled well enough to pick one to copy rates from.
 *
 * NOTHING IS EXCLUDED BY STATUS. An approved budget is the best source of
 * rates there is — it is the one somebody signed — and a rejected one may
 * still hold the right prices for the lines that were not the problem. Which
 * budget is being edited is the screen's to filter; this has no budget in
 * scope.
 */
export async function listCopyableBudgets(): Promise<
  { ok: true; budgets: CopyableBudget[] } | { ok: false; error: string }
> {
  if (!(await can("orders", "view"))) return { ok: false, error: "Forbidden" };
  const s = await createClient();
  /* THE CARD'S PICTURE, SMP No AND STYLE COME IN THE SAME READ (2026-12-02), by the path
     Fabric Plan's Copy from uses: the order's own style files, else style line → its
     approved sample costing (0850) → the sample style's files. If that richer embed
     fails, the plain read still lists every budget — a card without its picture must
     never cost the operator the list. */
  const BASE =
    "id, code, budget_date, description, status, lines:order_budget_lines(id), " +
    "orders:order_budget_orders(sno, garment_order:garment_order_amendments(" +
    "customer:customers(name), sales_order:sales_orders(order_number)";
  const RICH =
    BASE +
    ", files:garment_order_amendment_files(storage_path, mime_type, doc_kind, is_primary, file_name, style_ref_no), " +
    "styles:garment_order_amendment_styles(sno, style_ref_no, " +
    "sheet:cost_sheets!sample_cost_sheet_id(opp:opportunities!opportunity_id(code), " +
    "style:styles!style_id(files:sample_style_files(storage_path, mime_type, doc_kind, is_primary, file_name))))))";
  const read = (cols: string) =>
    s.from("order_budgets").select(cols).order("budget_date", { ascending: false }).order("created_at", { ascending: false });
  let { data, error } = await read(RICH);
  if (error) {
    console.error(`Budget Copy from: card pictures could not be read (${error.message}); listing budgets without them.`);
    ({ data, error } = await read(BASE + "))"));
  }
  // A FAILED QUERY IS AN ERROR, NOT AN EMPTY LIST — an empty picker reads as
  // "there is nothing to copy from", which is believable and wrong.
  if (error) return { ok: false, error: `Could not read the budgets: ${error.message}` };

  type Row = {
    id: string;
    code: string | null;
    budget_date: string;
    description: string | null;
    status: BudgetStatus;
    lines: { id: string }[] | null;
    orders:
      | {
          sno: number;
          garment_order: {
            customer: { name: string } | null;
            sales_order: { order_number: string | null } | null;
            files?: (CardFile & { style_ref_no: string | null })[] | null;
            styles?: { sno: number; style_ref_no: string | null; sheet: One<{ opp: One<{ code: string | null }>; style: One<{ files: CardFile[] | null }> }> }[] | null;
          } | null;
        }[]
      | null;
  };
  type CardFile = { storage_path: string; mime_type: string | null; doc_kind: string | null; is_primary: boolean | null; file_name: string | null };
  type One<T> = T | T[] | null;
  const one = <T,>(v: One<T> | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null));

  const budgets = ((data ?? []) as unknown as Row[]).map((b): CopyableBudget => {
    const first = [...(b.orders ?? [])].sort((a, c) => a.sno - c.sno)[0]?.garment_order ?? null;
    // The first style line WITH a sample picture, as Fabric Plan's card picks it.
    const styles = [...(first?.styles ?? [])].sort((a, c) => a.sno - c.sno);
    const pick =
      styles
        .map((st) => {
          const sheet = one(st.sheet);
          const files = one(sheet?.style)?.files ?? [];
          return { st, sheet, cover: coverOf(files.map((f) => ({ ...f, is_primary: !!f.is_primary })))?.storage_path ?? null };
        })
        .find((x) => x.cover) ?? null;
    const line = pick?.st ?? styles[0];
    const own = orderCover(first?.files ?? [], line?.style_ref_no ?? null);
    return {
      cover_path: own ?? pick?.cover ?? null,
      cover_bucket: own ? ("garment-order-docs" as const) : ("sample-docs" as const),
      smp_no: one((pick?.sheet ?? one(styles[0]?.sheet))?.opp)?.code ?? null,
      style_ref_no: line?.style_ref_no?.trim() || null,
      id: b.id,
      code: b.code,
      budget_date: b.budget_date,
      description: b.description,
      status: b.status,
      order_count: b.orders?.length ?? 0,
      line_count: b.lines?.length ?? 0,
      first_order: first
        ? {
            re_no: first.sales_order?.order_number ?? null,
            customer_name: first.customer?.name ?? null,
          }
        : null,
    };
  });
  return { ok: true, budgets };
}

/**
 * One budget's lines, in `sno` order, for `copyRatesFrom` to match against.
 *
 * Read-only and gated on `view`, like `loadCostLines`: copying writes nothing
 * until the operator saves the budget they are editing, and that save passes
 * `createOrderBudget` / `updateOrderBudget`'s own gates.
 */
export async function loadBudgetLinesForCopy(
  budgetId: string,
): Promise<{ ok: true; lines: BudgetLine[] } | { ok: false; error: string }> {
  if (!(await can("orders", "view"))) return { ok: false, error: "Forbidden" };
  const s = await createClient();
  const { data, error } = await s
    .from("order_budget_lines")
    .select("*")
    .eq("budget_id", budgetId)
    .order("sno", { ascending: true });
  if (error) return { ok: false, error: `Could not read that budget's lines: ${error.message}` };
  const lines = (data ?? []) as BudgetLine[];
  if (lines.length === 0) {
    // EMPTY-AND-EXPLAIN: a copy that silently changed nothing reads as a copy
    // that worked.
    return { ok: false, error: "That budget has no lines to copy" };
  }
  return { ok: true, lines };
}

/**
 * EVERY OTHER BUDGET'S PRICED LINES, for the hint under a blank Rate
 * (`lastRateFor`, copy-from.ts; 2026-09-22).
 *
 * Newest first — approved budgets ahead of the rest, then by budget date —
 * because the rule takes the FIRST budget that priced a line and never looks
 * further, so this order IS the rule's notion of "last". The budget being
 * edited is left out: its own lines are not its history.
 *
 * Only what the identity and the fact need is selected (no notes, no
 * quantities), capped at the 30 most recent budgets: a hint is a memory of
 * recent pricing, not an archive query. Read-only and gated on `view`, like
 * `loadBudgetLinesForCopy`; nothing is written until the operator saves.
 */
export async function loadRateHistory(
  excludeBudgetId: string | null,
): Promise<{ ok: true; budgets: RateHistoryBudget[] } | { ok: false; error: string }> {
  if (!(await can("orders", "view"))) return { ok: false, error: "Forbidden" };
  const s = await createClient();
  let q = s
    .from("order_budgets")
    .select(
      "id, code, status, budget_date, created_at, " +
        "lines:order_budget_lines(source, item_id, description, specification, currency_code, ex_rate, rate, " +
        "is_foc, is_import, process_id, cost_head_id, combo, style_ref_no, component_id, sub_category_id, rate_type)",
    )
    .order("budget_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(30);
  if (excludeBudgetId) q = q.neq("id", excludeBudgetId);
  const { data, error } = await q;
  // A FAILED QUERY IS AN ERROR, NOT AN EMPTY LIST — though here the screen
  // shows nothing either way; the message is for the console, not a toast.
  if (error) return { ok: false, error: `Could not read earlier budgets: ${error.message}` };
  type Row = { code: string | null; status: BudgetStatus; lines: RateHistoryBudget["lines"] | null };
  const rows = ((data ?? []) as unknown as Row[]).map((b) => ({
    code: b.code,
    status: b.status,
    lines: (b.lines ?? []).filter((l) => l.rate != null && !l.is_foc),
  }));
  const rank = (st: string) => (st === "approved" ? 0 : 1);
  return { ok: true, budgets: [...rows].sort((a, b) => rank(a.status) - rank(b.status)) };
}

// ---------------------------------------------------------------------------
// Fabric Processes — the breakdown a group re-splits from
// ---------------------------------------------------------------------------

/**
 * Every fabric process of these orders at FULL grain (process × fabric ×
 * colourway × panel), for the screen to re-split a group when the operator
 * changes For (`splitFabricProcess`).
 *
 * `refusals` are the report's own sentences for weights it could not place —
 * the screen should show them rather than let a re-split look complete.
 * Gated on `view` like `loadCostLines`: it reads, and writes nothing.
 */
export async function loadFabricProcessBreakdown(
  garmentOrderIds: string[],
): Promise<
  { ok: true; groups: FabricProcessGroup[]; refusals: string[] } | { ok: false; error: string }
> {
  if (!(await can("orders", "view"))) return { ok: false, error: "Forbidden" };
  if (garmentOrderIds.length === 0) {
    return { ok: false, error: "Add the garment orders first — the processes come from their Fabric BOMs" };
  }
  try {
    const { groups, refusals } = await fabricProcessBreakdown(garmentOrderIds);
    return { ok: true, groups, refusals };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "The Fabric BOMs could not be read" };
  }
}

/**
 * THE APPROVED SAMPLE QUOTE FOR AN ORDER, FOR THE MERCHANDISER (2026-12-02, artifact
 * "Budget Screen Plan": "see what the MD will see"). The MD's approval already compares
 * every budget with the sample quote its styles link to (`sampleBaselineOf` →
 * `quoteViewOf`); until now only the approver saw it, after the budget was sent. The
 * Budget screen asks for the same comparison while the budget is being built, so the
 * figures the merchandiser reads are, by construction, the ones the MD will read.
 *
 *   { ok: true, sample: null }   no style of the order links an approved sample
 *   { ok: true, sample }         the comparison, or its own refusal (`sample.ok === false`)
 *   { ok: false, error }         the read failed — the panel says so; nothing is blocked
 */
export async function loadBudgetSampleQuote(
  orderId: string,
): Promise<{ ok: true; sample: SampleComparison | null } | { ok: false; error: string }> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) {
    return { ok: true, sample: null };
  }
  if (!(await can("orders", "view"))) return { ok: false, error: "You do not have access to budgets." };
  try {
    return { ok: true, sample: await sampleBaselineOf(orderId) };
  } catch (e) {
    console.error("[budget] loadBudgetSampleQuote", e);
    return { ok: false, error: "The sample quote could not be read." };
  }
}

/**
 * OPEN ONE BUDGET, WHOLE (2026-12-01, "every child is getting loading"). The Budget
 * screen now receives every budget's HEADER with the page (`listOrderBudgetHeads`, no
 * cost lines); the one being opened is read whole here, by the same `getOrderBudget`
 * the submit, the report and the approval sheet already use. Same permission the page
 * asks (`orders:view`); RLS decides the rows.
 *
 *   { ok: true, budget }        the budget with its lines, orders and revisions
 *   { ok: true, budget: null }  no such budget for this caller
 *   { ok: false, error }        the read FAILED — never reported as "no budget"
 */
export async function loadOrderBudget(
  id: string,
): Promise<{ ok: true; budget: OrderBudget | null } | { ok: false; error: string }> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    return { ok: false, error: "That budget could not be found." };
  }
  if (!(await can("orders", "view"))) return { ok: false, error: "You do not have access to budgets." };
  try {
    return { ok: true, budget: await getOrderBudget(id) };
  } catch (e) {
    console.error("[budget] loadOrderBudget", e);
    return { ok: false, error: "This budget didn't load. Try again." };
  }
}
