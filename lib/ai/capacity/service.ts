import "server-only";
import { createClient } from "@/lib/supabase/server";
import { withCreators } from "@/lib/created-by";
import { isMissingTable } from "@/lib/ai/ask/lookups";
import type { UnitCapacityRow } from "./types";

/**
 * Unit Capacity rows the caller may see (RLS: Master Data view + the unit's
 * allocation). `installed: false` when 5000 has not been applied — the screen
 * says so instead of showing an empty list that reads as "no capacity entered".
 */
export async function listUnitCapacity(): Promise<{ installed: boolean; rows: UnitCapacityRow[] }> {
  const s = await createClient();
  const { data, error } = await s
    .from("unit_capacity")
    .select("id, location_id, effective_from, machines, operators, shift_hours, shifts_per_day, efficiency_pct, available_minutes_per_day, pieces_per_day, working_days_per_week, notes, is_active, created_at, created_by")
    .order("effective_from", { ascending: false })
    .order("id")
    .limit(1000);
  if (error) {
    if (isMissingTable(error.code)) return { installed: false, rows: [] };
    throw new Error(`Could not load unit capacity: ${error.message}`);
  }
  return { installed: true, rows: await withCreators((data ?? []) as UnitCapacityRow[]) };
}

/** Units for the picker. Active ones, plus — by the "Disabled rows" rule — the caller filters. */
export async function listCapacityUnits(): Promise<{ id: string; code: string | null; name: string; is_active: boolean }[]> {
  const s = await createClient();
  const { data, error } = await s.from("locations").select("id, code, name, is_active").order("name").limit(100);
  if (error) throw new Error(`Could not load units: ${error.message}`);
  return (data ?? []) as { id: string; code: string | null; name: string; is_active: boolean }[];
}
