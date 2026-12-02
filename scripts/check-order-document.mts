/**
 * check-order-document — does opening ONE garment order produce exactly what
 * the old list query produced for it? (2026-11-25, performance Batch C.)
 *
 * Until 2026-11-25 the Garment Order editor opened an order from the LIST
 * row, which embedded every child grid. It now reads the order on demand
 * (`GET /api/orders/<id>/document` → `getAmendmentDocument`). If that read
 * left out a child, or sorted one differently, the editor would open a grid
 * empty or reordered — and its next Save would write that back over the
 * stored rows (the 2026-10-05 pack-composition loss is the precedent).
 *
 * So for EVERY order this reads:
 *   OLD — the pre-2026-11-25 list select, FROZEN below as a literal, with the
 *         old sort, also frozen;
 *   NEW — `ORDER_DOCUMENT_SELECT` + `normalizeOrderDocument`, imported from
 *         the module the app itself runs;
 * and fails on any difference. It also checks that the slim list row is a
 * faithful subset of the old row for every column the list's cells read.
 *
 * Read-only, with the service-role key from `.env.local` (RLS would hide
 * other units' orders and make the comparison partial). Refuses to run
 * against any project but Raagam Roja.
 *
 *   node --no-warnings --experimental-strip-types scripts/check-order-document.mts
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the OLD side is a frozen
   copy of untyped PostgREST JSON; typing it would re-describe the very shape
   this script exists to compare, and a mistake there would hide a difference. */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import {
  ORDER_DOCUMENT_SELECT,
  ORDER_LIST_SELECT,
  normalizeOrderDocument,
} from "../lib/orders/amendments/order-document.ts";

const PROJECT_REF = "GARMENTS_REF_PENDING"; // GarmentS project ref — set once created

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
  console.error(`check-order-document — refusing: .env.local points at a project other than ${PROJECT_REF}.`);
  process.exit(1);
}
if (!key) {
  console.error("check-order-document — SUPABASE_SERVICE_ROLE_KEY is not set in .env.local.");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

/* ---- FROZEN: the list select exactly as it stood before 2026-11-25. ---- */
const OLD_SELECT =
  "*, sales_order:sales_orders(id,order_number,location_id), " +
  "customer:customers(id,code,name), " +
  "charges:garment_order_amendment_charges(*), " +
  "style_prices:garment_order_amendment_style_prices(*), " +
  "styles:garment_order_amendment_styles(*), " +
  "style_sizes:garment_order_amendment_style_sizes(*), " +
  "style_coordinates:garment_order_amendment_style_coordinates(*), " +
  "pack_components:garment_order_amendment_pack_components(*), " +
  "style_components:garment_order_amendment_style_components(*), " +
  "style_processes:garment_order_amendment_style_processes(*), " +
  "dyeings:garment_order_amendment_dyeings(*), " +
  "prints:garment_order_amendment_prints(*), " +
  "structures:garment_order_amendment_structures(*), " +
  "combos:garment_order_amendment_combos(*, structures:garment_order_amendment_combo_structures(*, components:garment_order_amendment_combo_components(*))), " +
  "price_details:garment_order_amendment_price_details(*), " +
  "approval_qtys:garment_order_amendment_approval_qtys(*), " +
  "pack_types:garment_order_amendment_pack_types(*), " +
  "pack_type_lines:garment_order_amendment_pack_type_lines(*), " +
  "ta_activities:garment_order_amendment_ta_activities(*), " +
  "ta_approvals:garment_order_amendment_ta_approvals(*), " +
  "quantities:garment_order_amendment_quantities(*, assort_lines:garment_order_amendment_assort_lines(*, sizes:garment_order_amendment_assort_line_sizes(*))), " +
  "country_sizes:garment_order_amendment_country_sizes(*), " +
  "files:garment_order_amendment_files(*)";

type Row = Record<string, unknown> & { id: string };
type Sno = { sno: number };
const bySno = <T extends Sno>(rows: T[] | undefined): T[] => [...(rows ?? [])].sort((a, b) => a.sno - b.sno);

/* ---- FROZEN: the sort the old list applied, copied verbatim. ---- */
function oldNormalize(r: any): Row {
  return {
    ...r,
    charges: bySno(r.charges),
    style_prices: bySno(r.style_prices),
    styles: bySno(r.styles),
    style_sizes: bySno(r.style_sizes),
    style_coordinates: bySno(r.style_coordinates),
    pack_components: bySno(r.pack_components),
    style_components: bySno(r.style_components),
    style_processes: bySno(r.style_processes),
    dyeings: bySno(r.dyeings),
    prints: bySno(r.prints),
    structures: bySno(r.structures),
    combos: bySno(r.combos).map((c: any) => ({
      ...c,
      structures: bySno(c.structures).map((st: any) => ({ ...st, components: bySno(st.components) })),
    })),
    price_details: bySno(r.price_details),
    approval_qtys: bySno(r.approval_qtys),
    pack_types: bySno(r.pack_types),
    pack_type_lines: bySno(r.pack_type_lines),
    ta_activities: bySno(r.ta_activities),
    ta_approvals: r.ta_approvals ?? [],
    quantities: bySno(r.quantities).map((q: any) => ({
      ...q,
      assort_lines: bySno(q.assort_lines).map((l: any) => ({ ...l, sizes: l.sizes ?? [] })),
    })),
    country_sizes: bySno(r.country_sizes),
  };
}

/** Stable JSON: object keys sorted, so key ORDER never counts as a difference. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/** First differing path, for a readable failure. */
function firstDiff(a: unknown, b: unknown, path = "$"): string | null {
  if (stable(a) === stable(b)) return null;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path}: length ${a.length} vs ${b.length}`;
    for (let i = 0; i < a.length; i++) {
      const d = firstDiff(a[i], b[i], `${path}[${i}]`);
      if (d) return d;
    }
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as object), kb = Object.keys(b as object);
    for (const k of new Set([...ka, ...kb])) {
      const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
  }
  return `${path}: ${stable(a).slice(0, 80)} vs ${stable(b).slice(0, 80)}`;
}

const { data: oldRows, error: oldErr } = await db.from("garment_order_amendments").select(OLD_SELECT).order("id");
if (oldErr) throw new Error(`old select failed: ${oldErr.message}`);
const { data: listRows, error: listErr } = await db.from("garment_order_amendments").select(ORDER_LIST_SELECT).order("id");
if (listErr) throw new Error(`list select failed: ${listErr.message}`);

const listById = new Map((listRows as unknown as Row[]).map((r) => [r.id, r]));
const problems: string[] = [];
let childRows = 0;

for (const raw of oldRows as unknown as Row[]) {
  const old = oldNormalize(raw);
  const { data: one, error } = await db.from("garment_order_amendments").select(ORDER_DOCUMENT_SELECT).eq("id", raw.id).maybeSingle();
  if (error || !one) {
    problems.push(`${raw.id}: document read failed — ${error?.message ?? "no row"}`);
    continue;
  }
  const doc = normalizeOrderDocument(one as any) as unknown as Row;
  const d = firstDiff(old, doc);
  if (d) problems.push(`${raw.id}: document differs at ${d}`);
  for (const v of Object.values(old)) if (Array.isArray(v)) childRows += v.length;

  // The slim list row: every header column identical, and the three narrow
  // embeds carrying exactly the old values for the columns they keep.
  const lr = listById.get(raw.id);
  if (!lr) {
    problems.push(`${raw.id}: missing from the list select`);
    continue;
  }
  const kept = (rows: unknown, cols: string[]) =>
    ((rows as Record<string, unknown>[] | null) ?? []).map((x) => Object.fromEntries(cols.map((c) => [c, x[c] ?? null])));
  const fileCols = ["file_name", "storage_path", "mime_type", "doc_kind", "style_ref_no", "is_primary", "print_on_report"];
  for (const [k, v] of Object.entries(lr)) {
    if (k === "quantities" || k === "styles") {
      const want = kept(raw[k], ["po_qty"]).map(stable).sort();
      const got = kept(v, ["po_qty"]).map(stable).sort();
      if (stable(want) !== stable(got)) problems.push(`${raw.id}: list ${k}.po_qty differs`);
    } else if (k === "files") {
      const want = kept(raw.files, fileCols).map(stable).sort();
      const got = kept(v, fileCols).map(stable).sort();
      if (stable(want) !== stable(got)) problems.push(`${raw.id}: list files differ`);
    } else if (stable(v) !== stable(raw[k])) {
      problems.push(`${raw.id}: list column ${k} differs`);
    }
  }
}

if (problems.length) {
  console.error(`check-order-document — FAIL (${problems.length}):`);
  for (const p of problems.slice(0, 40)) console.error(`  ${p}`);
  process.exit(1);
}
console.log(
  `check-order-document — ok: ${oldRows!.length} orders, ${childRows} top-level child rows, ` +
    `document identical to the pre-2026-11-25 list row; list rows a faithful subset.`,
);
