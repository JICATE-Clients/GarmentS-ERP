"use server";

import { revalidatePath } from "next/cache";

import { can } from "@/lib/auth/server";
import { isOwnProfileOnly } from "@/lib/hr/own-profile";
import { createClient } from "@/lib/supabase/server";
import {
  PARENT_COLUMN,
  personInput,
  staffBankAccountInput,
  type PersonKind,
} from "@/lib/hr/types";

/**
 * EDITING A SALARY REGISTRY / BANK ACCOUNT FROM THE LIST.
 *
 * The two list screens began read-only, on the argument that the person's own
 * record is the one place these fields are written. The client overruled it
 * (2026-09-12: "from here itself i wanna fill up the details"), and the
 * argument's substance is kept a different way: these actions do not re-state
 * a single rule. The schemas are PICKED from `personInput` and
 * `staffBankAccountInput`, so the capitals transform, the IFSC regex, the money
 * coercion and the enum vocabularies are the same objects the record editor
 * validates against. A second copy is what would have drifted, not a second
 * screen.
 *
 * WHAT STAYS THE RECORD'S ALONE: creating a person, their identity, and every
 * field outside these two panes. This writes the pay heads, the ESI/PF block,
 * the pay mode and one bank account — nothing else.
 */
type Result = { ok: true } | { ok: false; error: string };

/** Both screens list staff and workers together, so both tables are writable. */
const TABLE: Record<PersonKind, "staff" | "workers"> = {
  staff: "staff",
  worker: "workers",
};

const salaryPatch = personInput.pick({
  stat_gross: true,
  stat_basic: true,
  stat_da: true,
  stat_hra: true,
  act_gross: true,
  act_basic: true,
  act_da: true,
  act_hra: true,
  esi_status: true,
  esi_no: true,
  esi_date_of_joining: true,
  esi_date_of_leaving: true,
  esi_dispensary: true,
  pf_status: true,
  pf_no: true,
  pf_date_of_joining: true,
  pf_date_of_leaving: true,
});
export type SalaryPatch = typeof salaryPatch._input;

const bankPatch = personInput.pick({ pay_mode: true });
export type BankPatch = typeof bankPatch._input;
export type BankAccountPatch = typeof staffBankAccountInput._input;

/**
 * `esi_applicable` / `pf_applicable` are NOT sent, and must not be: a trigger
 * derives them from the statuses (0536, extended to workers by 0553). Sending
 * one here would be a second writer of a derived column, which is how the two
 * come to disagree.
 */
export async function saveSalaryRegistry(
  kind: PersonKind,
  id: string,
  data: SalaryPatch,
): Promise<Result> {
  if (!(await can("hr_payroll", "edit")) || (await isOwnProfileOnly())) return { ok: false, error: "Forbidden" };
  const parsed = salaryPatch.safeParse(data);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Validation failed",
    };
  }
  const supabase = await createClient();
  const { error } = await supabase
    .from(TABLE[kind])
    .update(parsed.data)
    .eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/hr/salary-registry");
  return { ok: true };
}

/**
 * ONE ACCOUNT PER PERSON, written as delete-then-insert.
 *
 * The client cut the editor to a single account ("why we need to add more
 * account only one account needed"), so "replace whatever is there" is the
 * whole operation and there is no row id for the screen to carry. An account
 * with nothing in it is not saved at all rather than stored blank — the same
 * blank-row rule the child grids obey.
 *
 * `pay_mode` lives on the PERSON and the rest on `hr_bank_accounts`, so this
 * writes two tables. Not a transaction: PostgREST has no cross-table one, and
 * the failure it would guard against — the account saving while the pay mode
 * does not — leaves the operator on the same screen with both values still in
 * front of them, which the error toast names.
 */
export async function saveBankDetails(
  kind: PersonKind,
  id: string,
  person: BankPatch,
  account: BankAccountPatch,
): Promise<Result> {
  if (!(await can("hr_payroll", "edit")) || (await isOwnProfileOnly())) return { ok: false, error: "Forbidden" };
  const p = bankPatch.safeParse(person);
  if (!p.success) {
    return { ok: false, error: p.error.issues[0]?.message ?? "Validation failed" };
  }
  const a = staffBankAccountInput.safeParse(account);
  if (!a.success) {
    return { ok: false, error: a.error.issues[0]?.message ?? "Validation failed" };
  }

  const supabase = await createClient();
  const { error: personErr } = await supabase
    .from(TABLE[kind])
    .update(p.data)
    .eq("id", id);
  if (personErr) return { ok: false, error: personErr.message };

  const parent = PARENT_COLUMN[kind];
  const { error: delErr } = await supabase
    .from("hr_bank_accounts")
    .delete()
    .eq(parent, id);
  if (delErr) return { ok: false, error: delErr.message };

  // A/c Type and Bank Type are NOT evidence of an account: the screen pre-fills them "Salary"
  // and "Own Bank" (user 2026-11-27),
  // so counting it would save an empty account for every person merely opened and saved, and
  // mark them complete. Only the fields an operator has to TYPE decide (AGENTS.md, "THE SEEDED
  // ROW IS SAVED UNLESS THE SAVE SIDE DROPS IT").
  const filled = Object.entries(a.data).some(
    ([k, v]) => k !== "ac_type" && k !== "bank_type" && v !== null && v !== undefined && v !== "",
  );
  if (filled) {
    const { error: insErr } = await supabase
      .from("hr_bank_accounts")
      .insert({ ...a.data, [parent]: id, sno: 1 });
    if (insErr) return { ok: false, error: insErr.message };
  }
  revalidatePath("/hr/bank-details");
  return { ok: true };
}

/**
 * A PERSON'S STANDING ALLOWANCES, FROM SALARY REGISTRY (user 2026-11-26: "add allowance in
 * the salary registry … what in the pay setup allowances will show the dropdown here").
 *
 * Not a new table: they are the person's RECURRING, ACTIVE allowance rows in `hr_adjustments`,
 * the same rows HR ▸ Pay ▸ Allowances & Deductions lists, so the two screens can never
 * disagree. A line whose type was already there has its amount updated; a new type is
 * inserted; a type taken OFF the grid is ENDED (status "ended"), never deleted — the row
 * stays as history. One-off and deduction rows are never touched here.
 */
export async function saveSalaryAllowances(
  kind: PersonKind,
  id: string,
  name: string,
  lines: { allowance_id: string; amount: number; rate_basis: "day" | "month" }[],
): Promise<Result> {
  if (!(await can("hr_payroll", "edit")) || (await isOwnProfileOnly())) return { ok: false, error: "Forbidden" };
  type Want = { amount: number; basis: "day" | "month" };
  const wanted = new Map<string, Want>();
  for (const l of lines) {
    if (!l.allowance_id) continue;
    const amt = Number(l.amount);
    if (!Number.isFinite(amt) || amt < 0) return { ok: false, error: "An allowance amount is not a valid figure." };
    wanted.set(l.allowance_id, { amount: amt, basis: l.rate_basis === "day" ? "day" : "month" });
  }
  const s = await createClient();
  // Per Day / Per Month lives in 0938's `rate_basis`. Until that migration has run the
  // column is absent (42703 / PGRST204), so the amounts still save, read as per month.
  let hasBasis = true;
  const read = (cols: string) =>
    s
      .from("hr_adjustments")
      .select(cols)
      .eq("employee_type", kind)
      .eq("employee_id", id)
      .eq("kind", "allowance")
      .eq("recurring", true)
      .eq("status", "active");
  let res = await read("id, allowance_id, amount, rate_basis");
  if (res.error && (res.error.code === "42703" || res.error.code === "PGRST204")) {
    hasBasis = false;
    res = await read("id, allowance_id, amount");
  }
  if (res.error) return { ok: false, error: res.error.message };
  const current = (res.data ?? []) as unknown as {
    id: string;
    allowance_id: string | null;
    amount: number;
    rate_basis?: string | null;
  }[];
  const basisCol = (b: "day" | "month") => (hasBasis ? { rate_basis: b } : {});

  const have = new Map<string, { id: string; amount: number; basis: string }>();
  for (const r of current)
    if (r.allowance_id) have.set(r.allowance_id, { id: r.id, amount: Number(r.amount), basis: r.rate_basis ?? "month" });

  const newIds = [...wanted.keys()].filter((x) => !have.has(x));
  let names = new Map<string, string>();
  if (newIds.length) {
    const { data: types, error } = await s.from("allowances").select("id, name").in("id", newIds);
    if (error) return { ok: false, error: error.message };
    names = new Map((types ?? []).map((t) => [t.id as string, t.name as string]));
  }
  for (const [aid, w] of wanted) {
    const h = have.get(aid);
    if (h) {
      if (h.amount !== w.amount || (hasBasis && h.basis !== w.basis)) {
        const { error } = await s
          .from("hr_adjustments")
          .update({ amount: w.amount, ...basisCol(w.basis) })
          .eq("id", h.id);
        if (error) return { ok: false, error: error.message };
      }
    } else {
      const { error } = await s.from("hr_adjustments").insert({
        employee_type: kind,
        employee_id: id,
        employee_name: name,
        kind: "allowance",
        label: names.get(aid) ?? "Allowance",
        allowance_id: aid,
        amount: w.amount,
        ...basisCol(w.basis),
        recurring: true,
        status: "active",
      });
      if (error) return { ok: false, error: error.message };
    }
  }
  const gone = [...have.entries()].filter(([aid]) => !wanted.has(aid)).map(([, h]) => h.id);
  if (gone.length) {
    const { error } = await s.from("hr_adjustments").update({ status: "ended" }).in("id", gone);
    if (error) return { ok: false, error: error.message };
  }
  revalidatePath("/hr/salary-registry");
  revalidatePath("/hr/adjustments");
  return { ok: true };
}
