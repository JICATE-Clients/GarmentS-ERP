import { requirePermission, can } from "@/lib/auth/server";
import {
  getOrderCategoryAssignments,
  getActiveCategories,
  getOrderOptions,
} from "@/lib/logistics/export-categories/service";
import { OrderCategoriesClient } from "./order-categories-client";

export default async function OrderCategoriesPage() {
  await requirePermission("logistics", "view");

  const [assignments, categories, orders, canCreate, canDelete] =
    await Promise.all([
      getOrderCategoryAssignments(),
      getActiveCategories(),
      getOrderOptions(),
      can("logistics", "create"),
      can("logistics", "delete"),
    ]);

  return (
    /* The header is the register's own band (2026-11-30); its Back replaces the old "← Logistics" button. */
    <OrderCategoriesClient
      assignments={assignments}
      categories={categories}
      orders={orders}
      canCreate={canCreate}
      canDelete={canDelete}
    />
  );
}
