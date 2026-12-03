import * as z from "zod/v4";
import { capsTextNullable } from "@/lib/validation/formats";

/**
 * Unit Capacity (5000, GarmentS-only) — one dated row per production unit.
 * `available_minutes_per_day` is a GENERATED column: read it, never send it.
 * `pieces_per_day` and `working_days_per_week` (5007) are what Ask GarmentS reads:
 * free = pieces per day x working days in the period - pieces due in it.
 */
export type UnitCapacityRow = {
  id: string;
  location_id: string;
  effective_from: string;
  machines: number;
  operators: number;
  shift_hours: number;
  shifts_per_day: number;
  efficiency_pct: number;
  available_minutes_per_day: number;
  pieces_per_day: number;
  working_days_per_week: number;
  notes: string | null;
  is_active: boolean;
  created_at: string;
  created_by: string | null;
  created_by_name?: string | null;
};

/** DD/MM/YYYY as typed (AGENTS.md "Dates") → YYYY-MM-DD as stored. ISO is accepted too. */
export function parseDdMmYyyy(v: string): string | null {
  const s = v.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : dmy ? [dmy[3], dmy[2].padStart(2, "0"), dmy[1].padStart(2, "0")] : [];
  if (!y) return null;
  const dt = new Date(`${y}-${m}-${d}T00:00:00Z`);
  if (isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== `${y}-${m}-${d}`) return null;
  return `${y}-${m}-${d}`;
}

const intIn = (label: string, min: number, max: number) =>
  z.coerce.number({ error: `${label} must be a number` }).int(`${label} must be a whole number`).min(min, `${label} must be at least ${min}`).max(max, `${label} must be at most ${max}`);
const numIn = (label: string, min: number, max: number) =>
  z.coerce.number({ error: `${label} must be a number` }).min(min, `${label} must be at least ${min}`).max(max, `${label} must be at most ${max}`);

export const unitCapacityInput = z.object({
  location_id: z.uuid("Pick a unit"),
  effective_from: z.string().transform((v, ctx) => {
    const iso = parseDdMmYyyy(v);
    if (!iso) {
      ctx.addIssue({ code: "custom", message: "Effective from must be a date (DD/MM/YYYY)" });
      return z.NEVER;
    }
    return iso;
  }),
  machines: intIn("Machines", 0, 100_000),
  operators: intIn("Operators", 0, 100_000),
  shift_hours: numIn("Shift hours", 0.5, 24),
  shifts_per_day: intIn("Shifts per day", 1, 3),
  efficiency_pct: numIn("Efficiency %", 1, 100),
  pieces_per_day: intIn("Pieces / day", 0, 10_000_000),
  working_days_per_week: intIn("Working days / week", 1, 7),
  notes: capsTextNullable(),
  is_active: z.boolean(),
});
export type UnitCapacityInput = z.input<typeof unitCapacityInput>;
