import { redirect } from "next/navigation";

/**
 * Approval Flows MOVED to Administration ▸ System ▸ Approval Settings
 * (2026-11-24, doc/admin/approval-settings-plan.md). The old address keeps working.
 */
export default function ApprovalFlowsPage() {
  redirect("/admin/approval-settings");
}
