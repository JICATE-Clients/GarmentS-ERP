import { z } from "zod";

// ============================================================================
// Deductions — HR master (0255). Legacy EDP2 "Deduction" form: auto ID · Inactive ·
// Name · Sequence · Type (Fixed / Variable) · Base Head. Flat header master, the
// simpler sibling of Allowance (0254): the Type radio is the Fixed/Variable calc
// mode itself — there are no PF/ESI eligibility flags and no Allowance/Other wrapper.
// ============================================================================
export const CALC_TYPES = ["Fixed", "Variable"] as const;
export type CalcType = (typeof CALC_TYPES)[number];

export interface Deduction {
  id: string;
  entry_no: number;
  name: string;
  sequence: number;
  calc_type: CalcType | null;
  base_head: boolean;
  inactive: boolean;
  created_at: string;
  updated_at: string;
}

export const deductionInput = z.object({
  name: z.string().min(1, "Name is required"),
  // OPTIONAL, NOT DEFAULT 0 (2026-11-26): Pay Setup's Deduction tab has no Seq box, and a
  // default would reset an edited row's order to 0. Left out, an update keeps the stored
  // value and an insert takes the column default (0). Master Data still sends it.
  sequence: z.coerce.number().int().min(0).optional(),
  calc_type: z.enum(CALC_TYPES).nullable().default(null),
  base_head: z.boolean().default(false),
  inactive: z.boolean().default(false),
});
export type DeductionInput = z.infer<typeof deductionInput>;
