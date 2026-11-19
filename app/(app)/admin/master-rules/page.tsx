import { can, requirePermission } from "@/lib/auth/server";
import { PageHeader } from "@/components/ui/page-header";
import { getAppRules } from "@/lib/admin/app-rules";
import { MasterRulesScreen } from "./master-rules-screen";

/**
 * Administration ▸ System ▸ Master Rules (0881, client 2026-11-19). App-wide limits the code
 * reads instead of hard-coding: today the Max Allowed Fabric Gain % on a knitting receipt.
 */
export default async function MasterRulesPage() {
  await requirePermission("system_admin", "view");
  const [rules, canEdit] = await Promise.all([getAppRules(), can("system_admin", "edit")]);
  return (
    <div className="space-y-4">
      <PageHeader title="Master Rules" description="App-wide limits the screens enforce." />
      <MasterRulesScreen rules={rules} canEdit={canEdit} />
    </div>
  );
}
