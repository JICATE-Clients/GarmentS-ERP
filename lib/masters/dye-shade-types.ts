import { z } from "zod";
import { capsName, capsTextNullable } from "@/lib/validation/formats";
import type { ShadeGroup } from "@/lib/process/rate-confirmation-types";

// ============================================================================
// Shades (0874) — Master Data ▸ Materials ▸ Shades. A Shade No is the lab-dip
// shade code the dyer works to; it belongs to ONE of Rate Confirmation's five
// shade groups, which is what prices a dyeing line. Processing Delivery picks a
// Shade No per dyeing line and its group fills itself (user D1, 2026-11-19).
// Colour and buyer are optional context.
// ============================================================================

/** The five codes 0859 / 0874 allow — the same list as `SHADE_GROUPS`. */
export const SHADE_GROUP_CODES = ["white_bleach", "light_pastels", "medium_brights", "dark_extra_dark", "special_melange"] as const satisfies readonly ShadeGroup[];

export interface DyeShade {
  id: string;
  shade_no: string;
  shade_group: ShadeGroup;
  color_name: string | null;
  customer_id: string | null;
  inactive: boolean;
  created_at: string;
  created_by: string | null;
  updated_at: string;
}

/** What a dyeing line's picker needs. */
export type DyeShadeOption = Pick<DyeShade, "id" | "shade_no" | "shade_group" | "color_name" | "customer_id" | "inactive">;

export const dyeShadeInput = z.object({
  shade_no: capsName(),
  shade_group: z.enum(SHADE_GROUP_CODES, { message: "Pick the shade group" }),
  color_name: capsTextNullable(),
  customer_id: z.string().uuid().nullable().optional(),
  inactive: z.boolean().optional(),
});
export type DyeShadeInput = z.infer<typeof dyeShadeInput>;
