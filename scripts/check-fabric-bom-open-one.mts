/**
 * check-fabric-bom-open-one — does opening ONE Fabric Plan produce exactly what the old
 * full list produced for it? And does the light Copy-from list agree with what the screen
 * used to build from the full list? (2026-12-01, "every child is getting loading".)
 *
 * Until 2026-12-01 Fabric Plan read EVERY plan with all twelve child tables on every
 * visit; opening, and copying from, a plan meant finding it in that list. Now a plan is
 * read alone (`getFabricBom`) and the Copy-from menu reads `listFabricBomCopySources`.
 * A child left out or sorted differently would open a grid empty or reordered, and the
 * next Save would write that back over the stored rows.
 *
 * So for EVERY plan this compares:
 *   OLD — the pre-2026-12-01 list select and shaping, FROZEN below;
 *   NEW — `FABRIC_BOM_DOC_SELECT` + `shapeFabricBom` (the module the app runs), read ONE
 *         plan at a time with `.eq("id", …)`, exactly as the app now does;
 * and the Copy-from entries: the old screen's derivation from the full rows against the
 * light query's (`code`, customer, order no, dia and line counts, and which plans are
 * offered at all). Prints the time and size each way.
 *
 * Read-only, service-role key from `.env.local`; refuses any project but Raagam Roja.
 *
 *   node --no-warnings --experimental-strip-types scripts/check-fabric-bom-open-one.mts
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the OLD side is a frozen copy of
   untyped PostgREST JSON; typing it would re-describe the very shape being compared. */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { FABRIC_BOM_DOC_SELECT, shapeFabricBom } from "../lib/orders/fabric-bom/doc-select.ts";

const PROJECT_REF = "GARMENTS_REF_PENDING"; // GarmentS project ref — set once created
const NAME = "check-fabric-bom-open-one";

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

/* ---- FROZEN: the list select exactly as it stood before 2026-12-01. ---- */
const OLD_SELECT =
  "*, garment_order:garment_order_amendments(id, code, po_no, amend_date, delivery_date, " +
  "excess_pct, rejection_rule_id, customer:customers(id,code,name), " +
  "sales_order:sales_orders(id,order_number)), " +
  "lines:order_fabric_bom_lines(*), " +
  "manualEntries:order_fabric_bom_manual_entries(*, " +
  "components:order_fabric_bom_manual_components(*), " +
  "combos:order_fabric_bom_manual_combos(*), " +
  "sizes:order_fabric_bom_manual_sizes(*)), " +
  "requirements:order_fabric_bom_requirements(*), " +
  "dias:order_fabric_bom_dias(*), " +
  "processes:order_fabric_bom_processes(*), " +
  "processScopes:order_fabric_bom_process_scope(*), " +
  "yarns:order_fabric_bom_yarns(*, stages:order_fabric_bom_yarn_stages(*)), " +
  "ydRepeats:order_fabric_bom_yd_repeats(*), " +
  "ydCombinations:order_fabric_bom_yd_combinations(*, " +
  "colors:order_fabric_bom_yd_combination_colors(*))";

/* ---- FROZEN: the old shaping. ---- */
const bySno = (a: any, b: any) => a.sno - b.sno;
function oldShape(r: any) {
  return {
    ...r,
    lines: [...(r.lines ?? [])].sort(bySno),
    manualEntries: [...(r.manualEntries ?? [])].sort(bySno).map((e: any) => ({
      ...e,
      components: e.components ?? [],
      combos: e.combos ?? [],
      sizes: [...(e.sizes ?? [])].sort(bySno),
    })),
    requirements: [...(r.requirements ?? [])].sort(bySno),
    dias: [...(r.dias ?? [])].sort(bySno),
    processes: [...(r.processes ?? [])].sort(bySno),
    yarns: [...(r.yarns ?? [])].sort(bySno).map((y: any) => ({ ...y, stages: [...(y.stages ?? [])].sort(bySno) })),
    ydCombinations: (r.ydCombinations ?? []).map((c: any) => ({ ...c, colors: [...(c.colors ?? [])].sort(bySno) })),
  };
}
/* ---- FROZEN: how the screen built a Copy-from entry from a full row. ---- */
function oldCopyEntry(b: any) {
  return {
    id: b.id,
    code: b.code ?? "(no code)",
    customer: b.garment_order?.customer?.name ?? null,
    orderNo: b.garment_order?.po_no ?? b.garment_order?.code ?? null,
    dias: (b.dias ?? []).length,
    lines: (b.lines ?? []).length,
  };
}

/** A stable rendering: object keys sorted, so key order can never fake a difference. */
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
/** Children with no `sno` were never sorted (the app treats them as SETS), and PostgREST
 *  promises no order — so they are compared as sets, here only, never in the app. */
const asSet = (xs: unknown[] | undefined) => [...(xs ?? [])].map((x) => JSON.stringify(x)).sort();
function canonPlan(p: any) {
  const c: any = canon(p);
  c.processScopes = asSet(c.processScopes);
  c.ydRepeats = asSet(c.ydRepeats);
  c.ydCombinations = asSet(c.ydCombinations);
  c.manualEntries = (c.manualEntries ?? []).map((e: any) => ({ ...e, components: asSet(e.components), combos: asSet(e.combos) }));
  return JSON.stringify(c);
}

const t0 = performance.now();
const { data: oldRows, error: oldErr } = await db
  .from("order_fabric_boms")
  .select(OLD_SELECT)
  .order("created_at", { ascending: true });
const oldMs = performance.now() - t0;
if (oldErr) {
  console.error(`${NAME} — the OLD full-list read failed: ${oldErr.message}`);
  process.exit(1);
}
const old = (oldRows ?? []).map(oldShape);
const oldBytes = JSON.stringify(oldRows ?? []).length;

let failures = 0;
let newMs = 0;
let maxMs = 0;
let maxBytes = 0;
for (const o of old) {
  const t = performance.now();
  const { data, error } = await db.from("order_fabric_boms").select(FABRIC_BOM_DOC_SELECT).eq("id", o.id).maybeSingle();
  const ms = performance.now() - t;
  newMs += ms;
  maxMs = Math.max(maxMs, ms);
  if (error || !data) {
    failures++;
    console.error(`FAIL ${o.code ?? o.id}: the one-plan read ${error ? `failed: ${error.message}` : "found nothing"}`);
    continue;
  }
  maxBytes = Math.max(maxBytes, JSON.stringify(data).length);
  const fresh = shapeFabricBom(data as any);
  if (canonPlan(fresh) !== canonPlan(o)) {
    failures++;
    const a: any = JSON.parse(canonPlan(o));
    const b: any = JSON.parse(canonPlan(fresh));
    const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)]));
    const diff = keys.find((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    console.error(`FAIL ${o.code ?? o.id}: differs from the old list's copy (first difference: "${diff}")`);
  }
}

/* ---- The Copy-from menu: the light query, exactly as service.ts runs it. ---- */
const { data: lightRows, error: lightErr } = await db
  .from("order_fabric_boms")
  .select(
    "id, code, garment_order:garment_order_amendments(code, po_no, customer:customers(name)), " +
      "dias:order_fabric_bom_dias(count), lines:order_fabric_bom_lines(count)",
  )
  .order("created_at", { ascending: true });
if (lightErr) {
  console.error(`${NAME} — the light Copy-from read failed: ${lightErr.message}`);
  process.exit(1);
}
const light = (lightRows ?? [])
  .map((r: any) => ({
    id: r.id,
    code: r.code ?? "(no code)",
    customer: r.garment_order?.customer?.name ?? null,
    orderNo: r.garment_order?.po_no ?? r.garment_order?.code ?? null,
    dias: r.dias?.[0]?.count ?? 0,
    lines: r.lines?.[0]?.count ?? 0,
  }))
  .filter((r: any) => r.dias > 0 || r.lines > 0);
const oldMenu = (oldRows ?? [])
  .filter((b: any) => (b.dias ?? []).length > 0 || (b.lines ?? []).length > 0)
  .map(oldCopyEntry);
if (JSON.stringify(canon(light)) !== JSON.stringify(canon(oldMenu))) {
  failures++;
  console.error(`FAIL Copy-from menu: the light list (${light.length}) differs from the old one (${oldMenu.length}).`);
}

const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
console.log(
  `${NAME} — ${old.length} plans compared, Copy-from menu ${light.length} entries.\n` +
    `  OLD  every plan, every visit : ${oldMs.toFixed(0)} ms, ${kb(oldBytes)}\n` +
    `  NEW  one plan, when opened   : avg ${(newMs / Math.max(1, old.length)).toFixed(0)} ms, worst ${maxMs.toFixed(0)} ms, largest ${kb(maxBytes)}\n` +
    `  NEW  Copy-from menu          : ${kb(JSON.stringify(lightRows ?? []).length)}`,
);
if (old.length === 0) {
  console.error(`${NAME} — no plans to compare; nothing was proven.`);
  process.exit(1);
}
if (failures) {
  console.error(`${NAME} — ${failures} difference(s). Do not ship.`);
  process.exit(1);
}
console.log(`${NAME} — every plan opens identical to the old list's copy, and the Copy-from menu is unchanged.`);
