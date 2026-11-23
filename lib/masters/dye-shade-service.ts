import "server-only";
import { createClient } from "@/lib/supabase/server";
import { withCreators } from "@/lib/created-by";
import type { DyeShade, DyeShadeOption } from "./dye-shade-types";

export async function listDyeShades(): Promise<DyeShade[]> {
  const s = await createClient();
  const { data, error } = await s.from("dye_shades").select("*").order("created_at");
  if (error) throw new Error(`Could not load shades: ${error.message}`);
  return withCreators((data ?? []) as DyeShade[]);
}

/** Every shade with its inactive flag — the picker hides inactive ones but keeps a line's own. */
export async function listDyeShadeOptions(): Promise<DyeShadeOption[]> {
  const s = await createClient();
  const { data, error } = await s.from("dye_shades").select("id, shade_no, shade_group, color_name, customer_id, inactive").order("shade_no");
  if (error) throw new Error(`Could not load shades: ${error.message}`);
  return (data ?? []) as DyeShadeOption[];
}

/**
 * The buyers a shade may name — active customers, plus any switched-off one a shade
 * already holds (Disabled rows: the value a record holds survives, the rest are gone).
 */
export async function listShadeBuyerOptions(held: (string | null)[]): Promise<{ value: string; label: string }[]> {
  const s = await createClient();
  const { data, error } = await s.from("customers").select("id, name, inactive").order("name");
  if (error) throw new Error(`Could not load buyers: ${error.message}`);
  const keep = new Set(held.filter(Boolean) as string[]);
  return ((data ?? []) as { id: string; name: string; inactive: boolean | null }[])
    .filter((c) => !c.inactive || keep.has(c.id))
    .map((c) => ({ value: c.id, label: c.inactive ? `${c.name} (inactive)` : c.name }));
}
