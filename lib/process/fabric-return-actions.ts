"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { can } from "@/lib/auth/server";
import { writeAudit } from "@/lib/audit";

type Fail = { ok: false; error: string };

export type FabricReturnLineInput = { dc_line_id: string; returned_qty: number; store_id: string; bin_id: string | null };

/**
 * POST A FABRIC RETURN (0877) — unprocessed fabric back from a processor, in one transaction:
 * `processing_fabric_return_post` caps each line at what is still out, moves the kg out of the
 * Processing store into the store / bin picked (the lot kept, so the stage it was sent at), states
 * the RE as owner, and adds to the DC line's returned kg — which Close and the LIFO delete read.
 */
export async function postFabricReturn(
  dcId: string,
  header: { return_date: string; party_dc_no: string | null; notes: string | null },
  lines: FabricReturnLineInput[],
): Promise<{ ok: true; id: string } | Fail> {
  if (!(await can("stores", "edit"))) return { ok: false, error: "You do not have permission to take fabric back from a processor" };
  const live = lines.filter((l) => l.returned_qty > 0);
  if (!live.length) return { ok: false, error: "Enter the kg that came back on at least one line" };
  const s = await createClient();
  const { data, error } = await s.rpc("processing_fabric_return_post", { p_dc_id: dcId, p_lines: live, p_header: header });
  if (error) return { ok: false, error: error.message };
  const id = data as string;
  await writeAudit({ action: "processing_fabric_return.posted", entityType: "dc_return", entityId: id, metadata: { dc_id: dcId, lines: live.length } });
  revalidatePath("/process/fabric-returns");
  revalidatePath("/process/processing-delivery");
  revalidatePath("/process/processing-receipts");
  revalidatePath("/process/processing-analysis");
  revalidatePath("/purchase/dc");
  return { ok: true, id };
}
