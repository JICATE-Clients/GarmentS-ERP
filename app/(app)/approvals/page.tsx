import { requireUser, can } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { getMyQueue, getStrandedRuns, canAct, getAllOpenRuns, getMyRequests, getMyDecisions } from "@/lib/approvals/service";
import { WORKFLOWS } from "@/lib/approvals/workflows";
import { loadOrderApprovalCards } from "@/lib/approvals/order-approval-cards";
import { loadPoApprovalCards, loadPoChangeCards, type PoApprovalCard, type PoChangeCard } from "@/lib/approvals/po-approval-cards";
import { loadKnitRateCards, type KnitRateCard } from "@/lib/approvals/knitting-rate-cards";
import type { CanActVerdict, MyRequestItem } from "@/lib/approvals/types";
import { withCreators } from "@/lib/created-by";
import { ifInstalled } from "@/lib/approvals/install";
import { sweepSlaOpportunistically } from "@/lib/approvals/sla";
import { ApprovalsNotInstalled } from "@/components/approvals/approvals-not-installed";
import { ApprovalsViewToggle } from "@/components/approvals/approvals-view-toggle";
import {
  ApprovalsInboxScreen,
  type BudgetCard,
  type QueueRow,
  type RequestRow,
} from "./approvals-inbox-screen";

/**
 * MY APPROVALS — the one queue, across every module.
 *
 * ## THE PAGE IS NOT GATED ON A PERMISSION, AND THAT IS DELIBERATE
 *
 * `requirePermission("approvals", "view")` here would be wrong: `approvals:view`
 * is the WIDE right — see every run in the business, for support — and gating
 * the inbox on it would lock every ordinary approver out of their own queue.
 *
 * The queue needs no permission because it cannot leak: `approval_my_queue`
 * returns only rows the caller is an eligible approver for, resolved by the same
 * `approval_step_approvers` predicate that `approval_can_act` uses. Someone with
 * nothing to approve sees an empty list, which is the honest answer rather than
 * a denial. So the gate is only "are you signed in".
 *
 * ONE PREDICATE, TWO READERS — the skill draws this as the shape of the whole
 * engine, and it is why the badge can never disagree with the list. Do NOT
 * filter this queue client-side for any reason: a row that is here is actionable
 * by definition, and the skill's troubleshooting table lists "badge count ≠ list
 * length" with exactly that cause.
 */
export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Signed-in only — `requireUser()`, not a permission. This used to be
  // `requirePermission("dashboard", "view")` on the belief that every signed-in
  // user holds `dashboard:view`. They do not: the 2026-09-22 audit (four real
  // non-super-admin logins) found only 5 of 13 roles hold it, so Accountant,
  // Store Keeper, HR Manager, Logistics Executive, Supervisor, CAD Technician,
  // Cutting Room Head and HR Executive were bounced to the dashboard with a
  // "No access" banner — and a flow naming any of them as an approver escalated
  // past them on SLA without them ever seeing the request. The lockout this
  // comment block warns against had arrived through a different key.
  const user = await requireUser();

  /**
   * SWEEP BEFORE READING (0601), not after.
   *
   * A run that escalated a minute ago belongs in THIS render of the queue, not
   * the next one — an approver who opens their inbox and does not see the thing
   * that was just escalated to them has been told nothing. `sweepSla` never
   * throws and throttles itself to once a minute per instance, so the cost on
   * the ordinary load is one RPC that returns zeros.
   *
   * It is a NET, not the mechanism: `vercel.json`'s cron is what makes an
   * escalation happen while nobody is looking. See `lib/approvals/sla.ts`.
   */
  await sweepSlaOpportunistically();

  /**
   * SUPER ADMIN ▸ "MINE | ALL OPEN" (0783).
   *
   * `isSuperAdmin`, not `realIsSuperAdmin`: an admin previewing a role sees
   * that role's page, toggle absent. `approval_open_runs` raises 42501 for
   * anyone else anyway — the hidden toggle is courtesy, the function is the
   * guard.
   *
   * "All open" is a SEPARATE read and a separate render. The badge and the
   * "Mine" list below still come from `approval_my_queue` alone, so the
   * invariant above (badge = list length) is untouched.
   */
  const superAdmin = user.isSuperAdmin;
  const view = superAdmin && (await searchParams).view === "all" ? "all" : "mine";
  /* "ALL OPEN" IS THE SAME SCREEN, NOT A LIST OF LINKS (user 2026-10-31,
     screenshot 3941: "don't redirect … approve, reject all in same screen").
     Same cards, same verdicts, same decision sheet; a super admin who is not the
     step's approver is told so in the sheet, and acts as an override. */
  if (view === "all") {
    const [open, viewAllOpen] = await Promise.all([ifInstalled(() => getAllOpenRuns()), can("approvals", "view")]);
    if (open === null) return <ApprovalsNotInstalled />;
    const rows: QueueRow[] = await withCreators(
      open.map((r) => ({ ...r, created_at: r.started_at, created_by: r.requested_by })),
    );
    return (
      <ApprovalsInboxScreen
        allOpen
        rows={rows}
        stranded={[]}
        canViewAll={viewAllOpen}
        budgets={await budgetCards(rows)}
        pos={await poCards(rows)}
        poChanges={await poChangeCards(rows)}
        knitRates={await knitRateCards(rows)}
        verdicts={await queueVerdicts(rows)}
        codes={await subjectCodes(rows)}
        faces={await hrFacesOf(rows)}
        /* A `key` because this element is made HERE, on the server, and rendered inside
           the client's PageHeader beside its other children — React's dev check read it
           as an unkeyed list child ("Each child in a list should have a unique key"). */
        viewToggle={<ApprovalsViewToggle key="approvals-view" view="all" />}
      />
    );
  }

  /* Same guard as the flows route — the queue RPC does not exist until 0502 is
     applied, and an inbox that crashes is a worse answer than one that says the
     engine is not installed. */
  /* MY REQUESTS and DECIDED (0807) ride along with the queue, in parallel — the
     phone's status tabs. An enrichment: a failure leaves the tab empty, never the
     inbox broken. */
  const [queue, viewAll, myRequests, myDecisions] = await Promise.all([
    ifInstalled(() => getMyQueue()),
    can("approvals", "view"),
    getMyRequests().catch((e) => {
      console.error("[approvals] my requests:", e instanceof Error ? e.message : e);
      return [];
    }),
    getMyDecisions().catch((e) => {
      console.error("[approvals] my decisions:", e instanceof Error ? e.message : e);
      return [];
    }),
  ]);
  if (queue === null) return <ApprovalsNotInstalled />;
  // Leave / encashment cards name the person, not LV-0003 (see subjectCodes).
  const people = await hrPeopleOf([...myRequests, ...myDecisions]);
  const named = <T extends { run_id: string; subject_code: string | null }>(r: T): T =>
    people[r.run_id] ? { ...r, subject_code: people[r.run_id] } : r;
  const decisionRows = myDecisions.map((d) => named(d));
  /* Who made a request's latest decision, by name — through `withCreators`, the
     app's one resolver, by handing it the actor as `created_by`. */
  const requestRows: RequestRow[] = (
    await withCreators(myRequests.map((q) => named(q)).map((q) => ({ ...q, created_by: q.last_actor_id ?? "" })))
  ).map(({ created_by_name, ...q }: MyRequestItem & { created_by: string; created_by_name?: string | null }) => ({
    ...q,
    actor_name: created_by_name ?? null,
  }));

  /**
   * THE STRANDED BANNER IS FOR SUPPORT, NOT FOR APPROVERS.
   *
   * A stranded run is an open run whose current step resolves to nobody — the
   * single highest-cost defect the skill records, because it raises no error and
   * is chased by no one. It is also unactionable by an ordinary approver: they
   * are by definition not on it. So the view is read only for someone holding
   * `approvals:view`, and skipped entirely otherwise rather than fetched and
   * hidden — the RLS would return it either way, and a query nobody renders is
   * a query nobody should run.
   */
  const stranded = viewAll ? ((await ifInstalled(() => getStrandedRuns())) ?? []) : [];

  /**
   * THE CREATED PAIR, THROUGH THE APP'S OWN HELPER — not a special case.
   *
   * AGENTS.md requires every listing to end with Created Date + Created User,
   * and this listing already holds both facts under the engine's names:
   * `started_at` is when the request was raised and `requested_by` is who raised
   * it. A run's creator IS its requester, so the pair is not being approximated
   * — it is being renamed to the two keys `withCreators` and `withCreatedColumns`
   * read.
   *
   * That matters more than tidiness. `creatorName()` refuses to print anything
   * uuid-shaped, so handing the raw `requested_by` to the table would give the
   * right column, correctly wired, with a dash in every row — the failure
   * AGENTS.md records as the one that hides. `withCreators` resolves the names
   * through `creator_names()` (SECURITY DEFINER), which is the only way that
   * works: `profiles_read_own` lets a user read only their OWN profile, so an
   * embed would resolve to null for every request raised by anybody else.
   */
  const rows: QueueRow[] = await withCreators(
    queue.items.map((q) => ({
      ...q,
      created_at: q.started_at,
      created_by: q.requested_by,
    })),
  );

  return (
    <ApprovalsInboxScreen
      rows={rows}
      stranded={stranded}
      canViewAll={viewAll}
      budgets={await budgetCards(rows)}
      pos={await poCards(rows)}
      poChanges={await poChangeCards(rows)}
      knitRates={await knitRateCards(rows)}
      verdicts={await queueVerdicts(rows)}
      codes={await subjectCodes(rows)}
      faces={await hrFacesOf([...rows, ...myRequests, ...myDecisions])}
      requests={requestRows}
      decisions={decisionRows}
      /* In the header row beside Approval Flows — super admin only. */
      viewToggle={superAdmin ? <ApprovalsViewToggle key="approvals-view" view="mine" /> : undefined}
    />
  );
}

/**
 * THE FIGURES THE PHONE CARD SHOWS — `doc/order/newfeature.md` §2.
 *
 * "Approvers view high-level budget metrics (Order Qty, Gross Sales, Total
 * Expenses, Profit %, Profit Value) in a clean card format."
 *
 * ## READ FROM `submitted_summary`, NEVER RECOMPUTED
 *
 * That column is the §4.2 snapshot `submitBudget` stores in the same write as
 * the status — the figures AS SUBMITTED. Recomputing them here would be a
 * second assembler for one number, and the MD would be approving a total the
 * merchandiser never saw. It is also what the desktop screen and the push
 * notification both read, so all three say the same thing by construction.
 *
 * ## ONE QUERY FOR THE WHOLE QUEUE
 *
 * Not one per card. A queue of twenty budgets is twenty round trips on a
 * phone's connection, and the inbox already renders without any of this — the
 * figures are an enrichment, so a failure returns an empty map and the cards
 * fall back to naming the document.
 */
async function budgetCards(rows: QueueRow[]): Promise<Record<string, BudgetCard>> {
  const ids = rows
    .filter((r) => r.workflow_key === WORKFLOWS.order_budget.key)
    .map((r) => r.subject_id);
  try {
    return await loadOrderApprovalCards(ids);
  } catch (e) {
    console.error("[approvals] order cards:", e instanceof Error ? e.message : e);
    return {};
  }
}

/**
 * A PURCHASE ORDER'S CARD (0764) — its total, the lines above or without a budget,
 * and what they take off the order's profit. Same contract as the budget cards: an
 * enrichment, so a failure returns an empty map and the row still opens the PO.
 */
async function poCards(rows: QueueRow[]): Promise<Record<string, PoApprovalCard>> {
  const ids = rows.filter((r) => r.workflow_key === WORKFLOWS.purchase_order.key).map((r) => r.subject_id);
  try {
    return await loadPoApprovalCards(ids);
  } catch (e) {
    console.error("[approvals] PO cards:", e instanceof Error ? e.message : e);
    return {};
  }
}

/**
 * A KNITTING ORDER OVER BUDGET (0858, spec Phase 1, user 2026-11-17) — per fabric the budget and
 * requested net rate and the cost variance, per RE the margin before and after. Same enrichment
 * contract: a failure is an empty map and the row still opens.
 */
async function knitRateCards(rows: QueueRow[]): Promise<Record<string, KnitRateCard>> {
  const ids = rows.filter((r) => r.workflow_key === WORKFLOWS.knitting_rate.key).map((r) => r.subject_id);
  // 0863 — dyeing / finishing process orders: the same figures, the same sheet.
  const procIds = rows.filter((r) => r.workflow_key === WORKFLOWS.process_rate.key).map((r) => r.subject_id);
  try {
    const [knit, proc] = await Promise.all([loadKnitRateCards(ids), loadKnitRateCards(procIds, "process_rate_approval_summary")]);
    return { ...knit, ...proc };
  } catch (e) {
    console.error("[approvals] knitting rate cards:", e instanceof Error ? e.message : e);
    return {};
  }
}

/** PO rate amendment / cancellation cards (0785) — same enrichment contract. */
async function poChangeCards(rows: QueueRow[]): Promise<Record<string, PoChangeCard>> {
  try {
    return await loadPoChangeCards(rows);
  } catch (e) {
    console.error("[approvals] PO change cards:", e instanceof Error ? e.message : e);
    return {};
  }
}

/**
 * THE DOCUMENT'S OWN NUMBER for a phone card that has no richer card (a leave
 * request's LV-0002, an indent's code) — read with the caller's own RLS, one query
 * per subject table, never per row. POs, budgets and PO changes name themselves
 * through their cards and are skipped. An enrichment: a table with no `code`, or
 * one the reader may not see, simply leaves the card on its workflow's name.
 *
 * AN HR REQUEST IS NAMED BY ITS PERSON, NOT ITS NUMBER (user 2026-11-06: "why
 * the code LV-0001 … I only want the name"). Leave and encashment answer with
 * the run's own person (0817 `hr_approval_stage`), which also reaches an HOD
 * who cannot read the staff row.
 */
const HR_PERSON_TABLES = new Set(["timeoff_requests", "timeoff_encashments", "timeoff_comp_off_credits"]);

/** run id → the person on an HR request, from the run's own context (0807).
 *  Read under 0808's policy: whoever can see the request sees its run. */
async function hrPeopleOf(rows: { run_id: string; subject_table: string }[]): Promise<Record<string, string>> {
  const ids = rows.filter((r) => HR_PERSON_TABLES.has(r.subject_table)).map((r) => r.run_id);
  if (!ids.length) return {};
  const s = await createClient();
  const { data, error } = await s.from("approval_runs").select("id, context").in("id", ids);
  if (error) return {};
  const out: Record<string, string> = {};
  for (const r of (data ?? []) as { id: string; context: { person_name?: string } | null }[])
    if (r.context?.person_name) out[r.id] = r.context.person_name;
  return out;
}

/** subject id → "staff:<id>" / "worker:<id>" for an HR request — the person's
 *  photo where the type icon would sit (user 2026-11-06). The run's own context
 *  (0807), like hrPeopleOf, so an HOD who cannot read the staff row still gets it. */
async function hrFacesOf(rows: { subject_id: string; subject_table: string | null }[]): Promise<Record<string, string>> {
  const ids = [...new Set(rows.filter((r) => r.subject_table && HR_PERSON_TABLES.has(r.subject_table)).map((r) => r.subject_id))];
  if (!ids.length) return {};
  const s = await createClient();
  const { data, error } = await s.from("approval_runs").select("subject_id, context").in("subject_id", ids);
  if (error) return {};
  const out: Record<string, string> = {};
  for (const r of (data ?? []) as { subject_id: string; context: { staff_id?: string; worker_id?: string } | null }[]) {
    const key = r.context?.staff_id ? `staff:${r.context.staff_id}` : r.context?.worker_id ? `worker:${r.context.worker_id}` : null;
    if (key) out[r.subject_id] = key;
  }
  return out;
}

async function subjectCodes(rows: QueueRow[]): Promise<Record<string, string>> {
  const skip = new Set<string>([WORKFLOWS.purchase_order.key, WORKFLOWS.order_budget.key, "po_rate_amendment", "po_cancellation"]);
  const byTable = new Map<string, string[]>();
  for (const r of rows) {
    if (skip.has(r.workflow_key) || !r.subject_table) continue;
    byTable.set(r.subject_table, [...(byTable.get(r.subject_table) ?? []), r.subject_id]);
  }
  if (!byTable.size) return {};
  const s = await createClient();
  const out: Record<string, string> = {};
  await Promise.all(
    [...byTable.entries()].map(async ([table, ids]) => {
      if (HR_PERSON_TABLES.has(table)) {
        const { data, error } = await s.rpc("hr_approval_stage", { p_subject_table: table, p_ids: ids });
        if (error) return;
        for (const d of (data ?? []) as { subject_id: string; person_name: string | null }[])
          if (d.person_name) out[d.subject_id] = d.person_name;
        return;
      }
      const { data, error } = await s.from(table).select("id, code").in("id", ids);
      if (error) return;
      for (const d of (data ?? []) as unknown as { id: string; code: string | null }[]) if (d.code) out[d.id] = d.code;
    }),
  );
  return out;
}

/**
 * MAY I ACT ON THIS ONE — the real verdict, per row.
 *
 * ## WHY THIS IS NOT ASSUMED FROM BEING IN THE QUEUE
 *
 * It nearly could be: both readers resolve through `approval_step_approvers`.
 * But `approval_can_act` asks ONE question more — a step may additionally
 * demand a `required_permission`, and the queue RPC does not test it. A row
 * can therefore be in your list and still refuse you, which is precisely the
 * case where synthesising `can_act: true` would put a button in front of
 * somebody the database is about to reject.
 *
 * So it is asked properly, in parallel, and a failure yields no verdict — the
 * card then shows the figures and no buttons, which is the safe direction.
 */
async function queueVerdicts(rows: QueueRow[]): Promise<Record<string, CanActVerdict>> {
  const out: Record<string, CanActVerdict> = {};
  await Promise.all(
    rows.map(async (r) => {
      try {
        const v = await canAct(r.run_id);
        if (v?.can_act) out[r.run_id] = v;
      } catch {
        /* one row's verdict failing must not empty the whole inbox */
      }
    }),
  );
  return out;
}
