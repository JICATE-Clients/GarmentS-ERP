"use server";

import { can } from "@/lib/auth/server";
import { testRoute, whoGets } from "./settings";
import type { ApprovalContext, ApprovalStep } from "./types";

/* Types are declared in `settings.ts` and imported by the screen from there —
   a "use server" file exporting a type breaks at runtime (raagam memory). */

type Res<T> = { ok: true; data: T } | { ok: false; error: string };

/** "Goes to" for steps being edited — the screen calls it as the roles change. */
export async function previewWhoGets(workflowKey: string, steps: ApprovalStep[]): Promise<Res<Awaited<ReturnType<typeof whoGets>>>> {
  if (!(await can("approvals", "edit"))) return { ok: false, error: "Forbidden" };
  try {
    return { ok: true, data: await whoGets(workflowKey, steps) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not read who approves" };
  }
}

/** Test it: which saved, active rule a pretend document gets, and who it reaches. */
export async function testApprovalRoute(workflowKey: string, context: ApprovalContext): Promise<Res<Awaited<ReturnType<typeof testRoute>>>> {
  if (!(await can("approvals", "edit"))) return { ok: false, error: "Forbidden" };
  try {
    return { ok: true, data: await testRoute(workflowKey, context) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not test the rule" };
  }
}
