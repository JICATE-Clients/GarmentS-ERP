/**
 * check-mba-open-one — does opening ONE Accessories Plan produce exactly what the old
 * full list produced for it? (2026-12-01, "every child is getting loading".)
 *
 * Until 2026-12-01 the Accessories Plan page read EVERY plan with EVERY child row on
 * every visit, and opening a plan meant finding it in that list. Opening now reads the
 * one plan (`getMaterialBomAmendment`). If that read left out a child, or sorted one
 * differently, the editor would open a grid empty or reordered — and its next Save would
 * write that back over the stored rows.
 *
 * So for EVERY plan this reads:
 *   OLD — the pre-2026-12-01 list select, FROZEN below as a literal, with the old sort;
 *   NEW — `MBA_DOC_SELECT` + `shapeMba`, imported from the module the app itself runs,
 *         read ONE plan at a time with `.eq("id", …)`, exactly as the app now does;
 * and fails on any difference. It also prints what the change buys: the old read's
 * time and size against one plan's.
 *
 * Read-only, with the service-role key from `.env.local` (RLS would hide other units'
 * plans and make the comparison partial). Refuses to run against any project but
 * Raagam Roja.
 *
 *   node --no-warnings --experimental-strip-types scripts/check-mba-open-one.mts
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the OLD side is a frozen copy of
   untyped PostgREST JSON; typing it would re-describe the very shape being compared. */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { MBA_DOC_SELECT, shapeMba } from "../lib/orders/material-bom-amendment/doc-select.ts";

const PROJECT_REF = "GARMENTS_REF_PENDING"; // GarmentS project ref — set once created
const NAME = "check-mba-open-one";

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
  "customer:customers(id,code,name), " +
  "items:material_bom_amendment_items(*, " +
  "components:material_bom_amendment_item_components(*), " +
  "slices:material_bom_amendment_item_slices(*)), " +
  "processes:material_bom_amendment_processes(*), " +
  "dc_lines:dc_line_items(mba_process_row_uid, sent_qty, returned_qty, " +
  "delivery_challan_id, challan:delivery_challans(code, dc_date, status, stock_posted_at)), " +
  "requirements:material_bom_amendment_requirements(*)";

/* ---- FROZEN: the old shaping. ---- */
const bySno = (a: any, b: any) => a.sno - b.sno;
function oldShape(r: any) {
  return {
    ...r,
    items: [...(r.items ?? [])].sort(bySno).map((it: any) => ({
      ...it,
      components: [...(it.components ?? [])].sort(bySno),
      slices: [...(it.slices ?? [])].sort(bySno),
    })),
    processes: [...(r.processes ?? [])].sort(bySno),
    requirements: [...(r.requirements ?? [])].sort(bySno),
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
/** `dc_lines` has no `sno` and PostgREST promises no order, so compare it as a set. */
function canonPlan(p: any) {
  const c: any = canon(p);
  c.dc_lines = [...(c.dc_lines ?? [])].map((x: unknown) => JSON.stringify(x)).sort();
  return JSON.stringify(c);
}

const t0 = performance.now();
const { data: oldRows, error: oldErr } = await db
  .from("material_bom_amendments")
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
  const { data, error } = await db.from("material_bom_amendments").select(MBA_DOC_SELECT).eq("id", o.id).maybeSingle();
  const ms = performance.now() - t;
  newMs += ms;
  maxMs = Math.max(maxMs, ms);
  if (error || !data) {
    failures++;
    console.error(`FAIL ${o.amendment_no ?? o.id}: the one-plan read ${error ? `failed: ${error.message}` : "found nothing"}`);
    continue;
  }
  maxBytes = Math.max(maxBytes, JSON.stringify(data).length);
  const fresh = shapeMba(data as any);
  if (canonPlan(fresh) !== canonPlan(o)) {
    failures++;
    // Name the first key that differs, so a failure says where to look.
    const a: any = canon(o);
    const b: any = canon(fresh);
    const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)]));
    const diff = keys.find((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
    console.error(`FAIL ${o.amendment_no ?? o.id}: differs from the old list's copy (first difference: "${diff}")`);
  }
}

const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
console.log(
  `${NAME} — ${old.length} plans compared.\n` +
    `  OLD  every plan, every visit : ${oldMs.toFixed(0)} ms, ${kb(oldBytes)}\n` +
    `  NEW  one plan, when opened   : avg ${(newMs / Math.max(1, old.length)).toFixed(0)} ms, worst ${maxMs.toFixed(0)} ms, largest ${kb(maxBytes)}`,
);
if (old.length === 0) {
  console.error(`${NAME} — no plans to compare; nothing was proven.`);
  process.exit(1);
}
if (failures) {
  console.error(`${NAME} — ${failures} plan(s) differ. Do not ship.`);
  process.exit(1);
}
console.log(`${NAME} — every plan opens identical to the old list's copy.`);
