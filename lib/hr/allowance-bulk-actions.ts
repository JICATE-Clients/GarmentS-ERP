"use server";

import { revalidatePath } from "next/cache";
import { can } from "@/lib/auth/server";
import { isOwnProfileOnly } from "@/lib/hr/own-profile";
import { createClient } from "@/lib/supabase/server";

export type BulkAllowanceChange = {
  allowance_id: string;
  kind: "staff" | "worker";
  id: string;
  name: string;
  /** null = take this allowance OFF the person (their line is ended, never deleted). */
  amount: number | null;
  basis: "day" | "month";
};

/**
 * PAY ▸ AMENDMENTS — ONE ALLOWANCE FOR MANY PEOPLE AT ONCE (user 2026-11-28: "if they want to give
 * tea allowance for everyone some amount they can't go individually every people salary registry
 * … they want to do bulk … edit individual, all at once same value, or dept wise").
 *
 * Writes EXACTLY the rows Salary Registry's Allowances tab reads and writes
 * (`saveSalaryAllowances`): one recurring, active `hr_adjustments` line per person per allowance
 * type. So a value set here is the value that person's Salary Registry shows, and the reverse.
 * Changing an amount updates that line; a new person gets a line; removing ends it (status
 * "ended"), the same as removing it in Salary Registry — nothing is deleted.
 */
export async function saveBulkAllowances(
  changes: BulkAllowanceChange[],
): Promise<{ ok: true; saved: number } | { ok: false; error: string }> {
  if (!(await can("hr_payroll", "edit")) || (await isOwnProfileOnly()))
    return { ok: false, error: "Forbidden" };
  for (const c of changes) {
    if (c.amount != null && (!Number.isFinite(c.amount) || c.amount < 0))
      return {
        ok: false,
        error: `The amount for ${c.name} is not a valid figure.`,
      };
  }
  const s = await createClient();
  const byType = new Map<string, BulkAllowanceChange[]>();
  for (const c of changes)
    (
      byType.get(c.allowance_id) ??
      byType.set(c.allowance_id, []).get(c.allowance_id)!
    ).push(c);

  let saved = 0;
  for (const [allowanceId, list] of byType) {
    const { data: type, error: tErr } = await s
      .from("allowances")
      .select("name")
      .eq("id", allowanceId)
      .maybeSingle();
    if (tErr) return { ok: false, error: tErr.message };
    const label = (type?.name as string | undefined) ?? "Allowance";

    // The lines these people already hold for this allowance — narrowed by their ids, in pages,
    // so a large selection never meets PostgREST's silent 1000-row cap.
    const have = new Map<
      string,
      { id: string; amount: number; basis: string }
    >();
    const ids = [...new Set(list.map((c) => c.id))];
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await s
        .from("hr_adjustments")
        .select("id, employee_type, employee_id, amount, rate_basis")
        .eq("kind", "allowance")
        .eq("allowance_id", allowanceId)
        .eq("recurring", true)
        .eq("status", "active")
        .in("employee_id", ids.slice(i, i + 200));
      if (error) return { ok: false, error: error.message };
      for (const r of data ?? [])
        have.set(`${r.employee_type}:${r.employee_id}`, {
          id: r.id as string,
          amount: Number(r.amount),
          basis: (r.rate_basis as string | null) ?? "month",
        });
    }

    const inserts: Record<string, unknown>[] = [];
    const ends: string[] = [];
    const updates = new Map<string, string[]>(); // "amount|basis" → line ids
    for (const c of list) {
      const h = have.get(`${c.kind}:${c.id}`);
      if (c.amount == null) {
        if (h) ends.push(h.id);
        continue;
      }
      if (!h) {
        inserts.push({
          employee_type: c.kind,
          employee_id: c.id,
          employee_name: c.name,
          kind: "allowance",
          label,
          allowance_id: allowanceId,
          amount: c.amount,
          rate_basis: c.basis,
          recurring: true,
          status: "active",
        });
      } else if (h.amount !== c.amount || h.basis !== c.basis) {
        const k = `${c.amount}|${c.basis}`;
        (updates.get(k) ?? updates.set(k, []).get(k)!).push(h.id);
      } else continue;
      saved++;
    }
    saved += ends.length;

    for (let i = 0; i < inserts.length; i += 200) {
      const { error } = await s
        .from("hr_adjustments")
        .insert(inserts.slice(i, i + 200));
      if (error) return { ok: false, error: error.message };
    }
    for (const [k, lineIds] of updates) {
      const [amount, basis] = k.split("|");
      const { error } = await s
        .from("hr_adjustments")
        .update({ amount: Number(amount), rate_basis: basis })
        .in("id", lineIds);
      if (error) return { ok: false, error: error.message };
    }
    if (ends.length) {
      const { error } = await s
        .from("hr_adjustments")
        .update({ status: "ended" })
        .in("id", ends);
      if (error) return { ok: false, error: error.message };
    }
  }
  revalidatePath("/hr/amendments");
  revalidatePath("/hr/salary-registry");
  revalidatePath("/hr/adjustments");
  return { ok: true, saved };
}
