/**
 * check:approve-screens — every approval workflow names the screen whose
 * Approve decides who gets it (0854, user 2026-11-16: Users & Access is the one
 * place that decides who approves).
 *
 *   1. every WORKFLOWS entry resolves to a catalog screen (approveScreenOf);
 *   2. 0854's back-fill VALUES list says the same thing the registry does —
 *      a workflow added later is stamped by saveFlow, but one re-keyed or moved
 *      without a matching migration would leave stored flows on the old screen.
 *
 * `--sql` prints the VALUES rows for a migration instead of checking.
 */
import fs from "node:fs";
import { WORKFLOWS } from "../lib/approvals/workflows";
import { approveScreenOf } from "../lib/approvals/approve-screen";

const rows = Object.keys(WORKFLOWS)
  .sort()
  .map((k) => ({ k, sc: approveScreenOf(k) }));

if (process.argv.includes("--sql")) {
  console.log(rows.map(({ k, sc }) => `    ('${k}', '${sc?.module}', '${sc?.key}')`).join(",\n"));
  process.exit(0);
}

const fails: string[] = [];
for (const { k, sc } of rows) if (!sc) fails.push(`${k}: its href resolves to no screen in the catalog`);

const mig = fs.readFileSync("supabase/migrations/0854_approval_approvers_hold_approve.sql", "utf8");
for (const { k, sc } of rows) {
  if (sc && !mig.includes(`('${k}', '${sc.module}', '${sc.key}')`)) {
    fails.push(`${k}: 0854 does not carry ('${k}', '${sc.module}', '${sc.key}') — stored flows would read another screen; write a migration re-stamping it`);
  }
}

if (fails.length) {
  console.error(`check:approve-screens — ${fails.length} problem(s):\n  ` + fails.join("\n  "));
  process.exit(1);
}
console.log(`check:approve-screens — ok: ${rows.length} workflows, each with its Approve screen.`);
