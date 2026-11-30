import { requirePermission, can } from "@/lib/auth/server";
import { getExportCategories } from "@/lib/logistics/export-categories/service";
import { ExportCategoriesClient } from "./export-categories-client";

export default async function ExportCategoriesPage() {
  await requirePermission("logistics", "view");

  const [categories, canCreate, canEdit, canDelete] = await Promise.all([
    getExportCategories(),
    can("logistics", "create"),
    can("logistics", "edit"),
    can("logistics", "delete"),
  ]);

  return (
    /* The header is the register's own band (2026-11-30); its Back replaces the old "← Logistics" button. */
    <ExportCategoriesClient
      categories={categories}
      canCreate={canCreate}
      canEdit={canEdit}
      canDelete={canDelete}
    />
  );
}
