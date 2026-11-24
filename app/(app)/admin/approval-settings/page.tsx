import { can, requirePermission } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { ifInstalled } from "@/lib/approvals/install";
import { ApprovalsNotInstalled } from "@/components/approvals/approvals-not-installed";
import { loadApprovalSettings } from "@/lib/approvals/settings";
import { approveScreenOf } from "@/lib/approvals/approve-screen";
import { WORKFLOW_LIST } from "@/lib/approvals/workflows";
import { MODULE_LABELS } from "@/lib/auth/types";
import { allScreens } from "@/lib/permissions/screen-catalog";
import { ApprovalSettingsScreen, type WorkflowGroup } from "./approval-settings-screen";

/**
 * Administration ▸ System ▸ APPROVAL SETTINGS (doc/admin/approval-settings-plan.md,
 * Phase 1, 2026-11-24). Every module's approval chain on one screen — it replaces
 * /approvals/flows, which now redirects here.
 *
 * Read by `system_admin` view (it is an Administration screen); CHANGED only by
 * `approvals` edit, the permission `saveApprovalFlow` and `approval_flows`' RLS
 * already ask. Someone who can see but not change it gets the screen read-only.
 */
export default async function ApprovalSettingsPage() {
  await requirePermission("system_admin", "view");
  const [data, canEdit] = await Promise.all([ifInstalled(() => loadApprovalSettings()), can("approvals", "edit")]);
  if (data === null) return <ApprovalsNotInstalled />;

  /* GROUPED BY THE MODULE WHOSE SCREEN DECIDES IT — the same screen whose Approve
     tick picks the approvers (0854), so the group and the rule cannot disagree. */
  const screens = allScreens();
  const labelOf = (key: string) => screens.find((s) => s.key === key)?.label ?? null;
  const byGroup = new Map<string, WorkflowGroup>();
  for (const wf of WORKFLOW_LIST) {
    const sc = approveScreenOf(wf.key);
    const group = sc ? MODULE_LABELS[sc.module] : "Other";
    if (!byGroup.has(group)) byGroup.set(group, { label: group, items: [] });
    byGroup.get(group)!.items.push({
      key: wf.key,
      label: wf.label,
      screenLabel: sc ? (labelOf(sc.key) ?? sc.key) : null,
    });
  }
  const groups = [...byGroup.values()].sort((a, b) => a.label.localeCompare(b.label));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Approval Settings"
        description="Who approves what, in every module. My Approvals follows exactly what is set here."
      />
      <ApprovalSettingsScreen data={data} groups={groups} canEdit={canEdit} />
    </div>
  );
}
