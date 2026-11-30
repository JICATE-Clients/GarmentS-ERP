import { requirePermission, can } from "@/lib/auth/server";
import { getEpcgDeclarations, getCurrencyOptions } from "@/lib/logistics/epcg/service";
import { EpcgClient } from "./epcg-client";

export default async function EpcgPage() {
  await requirePermission("logistics", "view");

  const [declarations, currencies, canCreate, canEdit, canDelete] =
    await Promise.all([
      getEpcgDeclarations(),
      getCurrencyOptions(),
      can("logistics", "create"),
      can("logistics", "edit"),
      can("logistics", "delete"),
    ]);

  return (
    /* The header is the register's own band (2026-11-30); its Back replaces the old "← Logistics" button. */
    <EpcgClient
      declarations={declarations}
      currencies={currencies}
      canCreate={canCreate}
      canEdit={canEdit}
      canDelete={canDelete}
    />
  );
}
