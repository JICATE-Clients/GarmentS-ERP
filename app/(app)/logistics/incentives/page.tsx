import { requirePermission, can } from "@/lib/auth/server";
import { getIncentiveFiles, getCurrencyOptions } from "@/lib/logistics/incentives/service";
import { IncentivesClient } from "./incentives-client";

export default async function IncentivesPage() {
  await requirePermission("logistics", "view");

  const [files, currencies, canCreate, canEdit, canDelete] = await Promise.all([
    getIncentiveFiles(),
    getCurrencyOptions(),
    can("logistics", "create"),
    can("logistics", "edit"),
    can("logistics", "delete"),
  ]);

  return (
    /* The header is the register's own band (2026-11-30); its Back replaces the old "← Logistics" button. */
    <IncentivesClient
      files={files}
      currencies={currencies}
      canCreate={canCreate}
      canEdit={canEdit}
      canDelete={canDelete}
    />
  );
}
