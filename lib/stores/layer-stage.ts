import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * THE FABRIC STAGE OF EACH STOCK LAYER (0864 / 0877, Processing Store plan gap 2): a layer id is
 * the `stock_ledger` row it was received on, and that row carries `fabric_stage_id`. Read for the
 * Transfer and Adjustment lot lists, so two lots of one fabric — one greige, one dyed — no longer
 * look alike. Null for a yarn / trim (no stage) and for fabric stock older than 0864 (Unstaged).
 */
export async function stageOfLayers(s: SupabaseClient, layerIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!layerIds.length) return out;
  const [{ data: rows }, { data: stages }] = await Promise.all([
    s.from("stock_ledger").select("id, fabric_stage_id").in("id", layerIds).not("fabric_stage_id", "is", null),
    s.from("config_lookups").select("id, name").eq("kind", "fabric_stage"),
  ]);
  const name = new Map(((stages ?? []) as { id: string; name: string }[]).map((x) => [x.id, x.name]));
  for (const r of (rows ?? []) as { id: string; fabric_stage_id: string }[]) {
    const n = name.get(r.fabric_stage_id);
    if (n) out.set(r.id, n);
  }
  return out;
}
