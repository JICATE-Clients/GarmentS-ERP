"use server";

import { can } from "@/lib/auth/server";
import { materialBomRequirementReport } from "./requirement-report";
import { loadVFinalForBom } from "@/lib/orders/amendments/v-final-actions";

/**
 * THE MATERIAL BOM'S REPORT, for the editor's Reports sheet — a server action so
 * the client component that renders it never talks to Supabase directly, the
 * same shape as `loadFabricBomEntryRegister`.
 *
 * Named `load…Report` on purpose: `check:order-reports` recognises a report by
 * its loader's NAME and refuses any file that renders one without reading
 * `ORDER_REPORTS` — which is what keeps this report on Order Entry's Reports
 * strip as well as behind the editor's button.
 */
export async function loadMaterialBomRequirementReport(bomId: string) {
  if (!(await can("orders", "view"))) return { refused: "Forbidden" };
  return materialBomRequirementReport(bomId);
}

/**
 * WHAT THE ACCESSORIES PLAN REPORTS SHEET SHOWS ON OPEN, IN ONE ACTION
 * (2026-11-25, performance audit). The sheet's `Promise.all` called this
 * report and `loadVFinalForBom` as two server actions — and server actions are
 * QUEUED, so they ran one after the other. Here they start together on the
 * server. Same rule as before: either failing fails the pair, as the client's
 * `Promise.all` did. The Fabric BOM sheet solved the same thing with a GET
 * route (`lib/orders/fabric-bom/reports-sheet.ts`); one action is enough here.
 */
export async function loadMaterialBomRequirementSheetReport(bomId: string) {
  const [requirement, vFinal] = await Promise.all([
    loadMaterialBomRequirementReport(bomId),
    loadVFinalForBom("material", bomId),
  ]);
  return { requirement, vFinal };
}
