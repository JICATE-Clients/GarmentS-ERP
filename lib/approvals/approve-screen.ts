import { screenOfPath } from "@/lib/permissions/screen-catalog";
import type { Module } from "@/lib/auth/types";
import type { ApprovalStep } from "./types";
import { WORKFLOWS, type WorkflowKey } from "./workflows";

/**
 * THE SCREEN WHOSE "APPROVE" DECIDES WHO GETS AN APPROVAL (user 2026-11-16:
 * "user role access will give based on roles — if that role has access for
 * approving they can, that's all").
 *
 * One place decides who approves: Users & Access. A flow step routes to a role
 * (or named people), and since 0854 only those who ALSO hold Approve on this
 * screen — after their own per-person changes — get it in My Approvals or may
 * act on it. Before, the step read `user_roles` alone, so a person whose
 * Approve was unticked on the Access screen still got every item.
 *
 * Derived from the workflow's own `href` (where its queue row opens), never
 * typed a second time: the screen an approver lands on IS the screen whose
 * Approve they need. `scripts/check-approve-screens.mts` fails the build when a
 * workflow resolves to no screen.
 */
export function approveScreenOf(key: string): { module: Module; key: string } | null {
  const wf = WORKFLOWS[key as WorkflowKey];
  if (!wf) return null;
  const sc = screenOfPath(wf.href.split("?")[0].replace(/\/:id\b.*/, ""));
  return sc ? { module: sc.module, key: sc.key } : null;
}

/**
 * Stamps every step with its workflow's Approve screen — the engine reads it
 * from the step because `approval_step_approvers` sees only the step, and a
 * run freezes its steps (`steps_snapshot`), so the rule travels with the run.
 */
export function withApproveScreen(workflowKey: string, steps: ApprovalStep[]): ApprovalStep[] {
  const sc = approveScreenOf(workflowKey);
  return steps.map((s) => ({
    ...s,
    approve_module: sc?.module ?? null,
    approve_screen_key: sc?.key ?? null,
  }));
}
