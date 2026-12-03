import { redirect } from "next/navigation";

/* OFF THE MENU (user 2026-12-02: "remove both, if i wanna add, ill let u know"). Recurring
   allowances are set on the person's Salary section and in Pay ▸ Amendments, so an old link
   lands there. The `hr_adjustments` rows are untouched and `adjustments-client.tsx` is kept:
   to restore the screen, bring back this page's body from git (before 2026-12-02) and its
   row in lib/nav/module-groups.ts. */
export default function AdjustmentsPage() {
  redirect("/hr/amendments");
}
