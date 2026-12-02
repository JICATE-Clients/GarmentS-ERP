/**
 * check-budget-heads — does the Budget screen still see every budget exactly as before?
 * (2026-12-01, "every child is getting loading".)
 *
 * Until 2026-12-01 the Budget screen read `listOrderBudgets` — every budget with every
 * cost line — on each visit. It now reads `listOrderBudgetHeads` (the same select with
 * the lines left out) and reads the one opened whole with `getOrderBudget`.
 *
 * The selects are read OUT OF service.ts itself (it is server-only and cannot be
 * imported here), so this runs exactly what the app runs — never a copy that can drift.
 * For EVERY budget it checks:
 *   1. HEADER  — the header row equals the full row in every field, except that `lines`
 *                is empty and each revision is cut to `id` + `revision_no` (the count
 *                `canDeleteBudget` reads — the baselines are 100 KB each);
 *   2. OPENED  — the one-budget read (`BUDGET_SELECT … .eq("id")`, getOrderBudget's
 *                query) equals that budget in the old full list, lines included.
 * Children are compared in the app's own order (`sno`, revisions by `revision_no`).
 *
 * Read-only, service-role key from `.env.local`; refuses any project but Raagam Roja.
 *
 *   node --no-warnings --experimental-strip-types scripts/check-budget-heads.mts
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- untyped PostgREST JSON on both sides. */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const PROJECT_REF = "GARMENTS_REF_PENDING"; // GarmentS project ref — set once created
const NAME = "check-budget-heads";

const env = Object.fromEntries(
  readFileSync(".env.local", "utf8")
    .split(/\r?\n/)
    .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]),
);
const url = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const key = env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!url.includes(PROJECT_REF)) {
  console.error(`${NAME} — refusing: .env.local points at a project other than ${PROJECT_REF}.`);
  process.exit(1);
}
if (!key) {
  console.error(`${NAME} — SUPABASE_SERVICE_ROLE_KEY is not set in .env.local.`);
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

/** A `const NAME = "…" + "…";` from service.ts, evaluated — comments between the pieces stripped. */
const source = readFileSync("lib/orders/budget/service.ts", "utf8");
function selectFrom(name: string): string {
  const m = source.match(new RegExp(`const ${name} =([\\s\\S]*?);\\s*\\n`));
  if (!m) {
    console.error(`${NAME} — ${name} not found in lib/orders/budget/service.ts`);
    process.exit(1);
  }
  const expr = m[1].replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  if (!/^[\s"+\w:(),.*!-]*$/.test(expr)) {
    console.error(`${NAME} — ${name} is not a plain string expression; update this check.`);
    process.exit(1);
  }
  return Function(`"use strict"; return (${expr});`)() as string;
}
const BUDGET_SELECT = selectFrom("BUDGET_SELECT");
const BUDGET_HEAD_SELECT = selectFrom("BUDGET_HEAD_SELECT");

/** The app's shaping (shapeBudgets' sort; the reopener names it adds are the same lookup both ways). */
const shape = (b: any) => ({
  ...b,
  orders: [...(b.orders ?? [])].sort((x: any, y: any) => x.sno - y.sno),
  lines: [...(b.lines ?? [])].sort((x: any, y: any) => x.sno - y.sno),
  revisions: [...(b.revisions ?? [])].sort((x: any, y: any) => x.revision_no - y.revision_no),
});
function canon(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canon);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.keys(v as object)
        .sort()
        .map((k) => [k, canon((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}
const same = (a: unknown, b: unknown) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

const t0 = performance.now();
const full = await db.from("order_budgets").select(BUDGET_SELECT).order("created_at", { ascending: true });
const fullMs = performance.now() - t0;
const t1 = performance.now();
const heads = await db.from("order_budgets").select(BUDGET_HEAD_SELECT).order("created_at", { ascending: true });
const headMs = performance.now() - t1;
if (full.error || heads.error) {
  console.error(`${NAME} — a list read failed: ${(full.error ?? heads.error)!.message}`);
  process.exit(1);
}
const fullRows = (full.data ?? []).map(shape);
const headRows = (heads.data ?? []).map((b: any) => shape({ ...b, lines: [] }));

let failures = 0;
if (fullRows.length !== headRows.length || fullRows.some((b: any, i: number) => b.id !== headRows[i]?.id)) {
  failures++;
  console.error(`FAIL the header list (${headRows.length}) is not the same budgets, in the same order, as the full list (${fullRows.length}).`);
}
let openMs = 0;
let maxOpenBytes = 0;
/** What the header list is MEANT to hold for a budget: everything, minus the lines, with
 *  each revision cut to its id and number (the list needs only the count). */
const asHeader = (f: any) => ({
  ...f,
  lines: [],
  revisions: (f.revisions ?? []).map((r: any) => ({ id: r.id, revision_no: r.revision_no })),
});
for (const f of fullRows) {
  const h = headRows.find((x: any) => x.id === f.id);
  if (h && !same(asHeader(f), h)) {
    failures++;
    const a: any = canon(asHeader(f));
    const b: any = canon(h);
    const k = Object.keys(a).find((x) => JSON.stringify(a[x]) !== JSON.stringify(b[x]));
    console.error(`FAIL ${f.code ?? f.id}: header differs from the full budget (first: "${k}")`);
  }
  const t = performance.now();
  const one = await db.from("order_budgets").select(BUDGET_SELECT).eq("id", f.id).maybeSingle();
  openMs += performance.now() - t;
  if (one.error || !one.data) {
    failures++;
    console.error(`FAIL ${f.code ?? f.id}: the one-budget read ${one.error ? `failed: ${one.error.message}` : "found nothing"}`);
    continue;
  }
  maxOpenBytes = Math.max(maxOpenBytes, JSON.stringify(one.data).length);
  if (!same(shape(one.data), f)) {
    failures++;
    console.error(`FAIL ${f.code ?? f.id}: opened alone, it differs from the old list's copy`);
  }
}

const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
console.log(
  `${NAME} — ${fullRows.length} budgets compared.\n` +
    `  OLD  every budget with every line, every visit : ${fullMs.toFixed(0)} ms, ${kb(JSON.stringify(full.data).length)}\n` +
    `  NEW  headers only, every visit                 : ${headMs.toFixed(0)} ms, ${kb(JSON.stringify(heads.data).length)}\n` +
    `  NEW  one budget whole, when opened            : avg ${(openMs / Math.max(1, fullRows.length)).toFixed(0)} ms, largest ${kb(maxOpenBytes)}`,
);
if (fullRows.length === 0) {
  console.error(`${NAME} — no budgets to compare; nothing was proven.`);
  process.exit(1);
}
if (failures) {
  console.error(`${NAME} — ${failures} difference(s). Do not ship.`);
  process.exit(1);
}
console.log(`${NAME} — every header matches its budget, and every budget opens identical to the old list's copy.`);
