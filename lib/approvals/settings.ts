import "server-only";
import { createClient } from "@/lib/supabase/server";
import { listFlows } from "./service";
import { listRoleOptions, type RoleOption } from "./admin";
import { withApproveScreen } from "./approve-screen";
import { RESOLVER_WORDS } from "./criteria";
import type { ApprovalContext, ApprovalFlow, ApprovalStep } from "./types";

/**
 * APPROVAL SETTINGS — the data behind Administration ▸ System ▸ Approval Settings
 * (doc/admin/approval-settings-plan.md, Phase 1).
 *
 * The one thing this file adds over the old Flows screen is **"Goes to"**: the
 * real people a step reaches today. The old screen counted a role's holders,
 * and since 0854 that count is no longer the answer — a holder without the
 * Approve tick on the workflow's screen does not get it. So the names come from
 * the ENGINE'S OWN resolver, `approval_step_approvers`, never from a second
 * implementation of "who approves" (the mistake `admin.ts` records).
 */

/** Who a step reaches. `auto` is set only for a resolver that depends on WHO
 *  SENDS the request (their HOD) — that answer cannot be known in advance. */
export type GoesTo = { names: string[]; auto: string | null };

/**
 * RESOLVERS THAT READ THE REQUESTER. The others in `RESOLVER_WORDS` are role
 * lookups ("anyone with Managing Director or HR Manager") — the same for every
 * requester, so the engine's empty answer for them really is "nobody", and
 * showing them as "Automatic" hid exactly that (Staff Fine, 2026-11-24).
 */
const REQUESTER_RESOLVERS = new Set(["hr_department_head"]);

/**
 * A REQUESTER NOBODY IS. `approval_step_approvers` drops the requester unless the
 * step allows self-approval, and `c.user_id <> NULL` is NULL — so passing null
 * would drop EVERYONE and every step would read "nobody". A nil uuid matches no
 * profile, so nobody is dropped as "the requester".
 */
const NO_REQUESTER = "00000000-0000-0000-0000-000000000000";

/** The people each step reaches, in step order — read through the engine. */
export async function whoGets(workflowKey: string, steps: ApprovalStep[]): Promise<GoesTo[]> {
  const s = await createClient();
  /* Stamped first, so an UNSAVED step in the editor is narrowed by the same
     Approve-screen rule its saved copy will be (0854). */
  const stamped = withApproveScreen(workflowKey, steps);
  const ids = await Promise.all(
    stamped.map(async (step) => {
      const { data, error } = await s.rpc("approval_step_approvers", {
        p_step: step,
        p_requester: NO_REQUESTER,
        p_scope: {},
        p_context: {},
      });
      if (error) throw new Error(`Could not read who approves: ${error.message}`);
      return ((data ?? []) as unknown[]).map(String);
    }),
  );
  const names = await nameMap(ids.flat());
  return stamped.map((step, i) => ({
    names: ids[i].map((id) => names.get(id) ?? "Unnamed user").sort((a, b) => a.localeCompare(b)),
    auto:
      step.approver_resolver && REQUESTER_RESOLVERS.has(step.approver_resolver)
        ? (RESOLVER_WORDS[step.approver_resolver] ?? step.approver_resolver)
        : null,
  }));
}

/** id → name through `creator_names` (0383): profiles are readable only by their owner. */
async function nameMap(ids: string[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(ids));
  if (unique.length === 0) return new Map();
  const s = await createClient();
  const { data, error } = await s.rpc("creator_names", { ids: unique });
  if (error) throw new Error(`Could not read approver names: ${error.message}`);
  return new Map(
    ((data ?? []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name ?? "Unnamed user"]),
  );
}

export type UnitOption = { id: string; code: string; name: string };

export type ApprovalSettingsData = {
  flows: ApprovalFlow[];
  roles: RoleOption[];
  units: UnitOption[];
  /** flow id → who each of its steps reaches today. */
  goesTo: Record<string, GoesTo[]>;
};

export async function loadApprovalSettings(): Promise<ApprovalSettingsData> {
  const s = await createClient();
  const [flows, roles, unitsRes] = await Promise.all([
    listFlows(),
    listRoleOptions(),
    // unbounded-read: exempt -- three units; a master that cannot reach 1000 rows.
    s.from("locations").select("id, code, name").order("code"),
  ]);
  if (unitsRes.error) throw new Error(`Could not read the units: ${unitsRes.error.message}`);
  /* In parallel, not one flow after another: ~30 flows × a round trip each would
     be seconds in series (raagam: load time = round trips). */
  const answers = await Promise.all(flows.map((f) => whoGets(f.workflow_key, f.steps ?? [])));
  const goesTo: Record<string, GoesTo[]> = {};
  flows.forEach((f, i) => (goesTo[f.id] = answers[i]));
  return { flows, roles, units: (unitsRes.data ?? []) as UnitOption[], goesTo };
}

export type RouteTest =
  | { matched: false }
  | { matched: true; flowId: string; flowName: string; steps: { label: string; role: string | null; goesTo: GoesTo; slaMinutes: number | null; onBreach: string | null }[] };

/**
 * TEST IT — which rule a pretend document would get, asked of the ENGINE.
 *
 * `approval_resolve_flow` is the function `approval_start_run` itself calls, so
 * the answer here cannot disagree with what a real submit does — unlike
 * `resolveFlowPreview` in criteria.ts, which is a builder-only mirror.
 */
export async function testRoute(workflowKey: string, context: ApprovalContext): Promise<RouteTest> {
  const s = await createClient();
  const { data, error } = await s.rpc("approval_resolve_flow", {
    p_workflow_key: workflowKey,
    p_tenant_id: null,
    p_scope: {},
    p_context: context,
  });
  if (error) throw new Error(`Could not test the rule: ${error.message}`);
  const flow = data as ApprovalFlow | null;
  /* A composite-returning function answers a row of NULLs, not null, when it
     finds nothing — the id is the honest test. */
  if (!flow?.id) return { matched: false };
  const steps = [...(flow.steps ?? [])].sort((a, b) => a.step_order - b.step_order);
  const goes = await whoGets(workflowKey, steps);
  return {
    matched: true,
    flowId: flow.id,
    flowName: flow.flow_name,
    steps: steps.map((st, i) => ({
      label: st.step_label,
      role: st.approver_role_key ?? null,
      goesTo: goes[i],
      slaMinutes: st.sla_minutes ?? null,
      onBreach: st.on_sla_breach ?? null,
    })),
  };
}
