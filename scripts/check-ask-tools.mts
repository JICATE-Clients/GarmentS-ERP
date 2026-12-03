/**
 * check-ask-tools — Ask GarmentS's six lookups, tested WITHOUT any AI call
 * (Phase C, overnight 2026-12-02).
 *
 *   npx tsx scripts/check-ask-tools.mts
 *
 * Five layers, each answering a different "how could this be wrong":
 *
 *  1. STATIC — the source of lib/ai/ask/lookups.ts must never import the service
 *     role, never write (insert/update/upsert/delete), and every `.from(…)` read must
 *     carry a `.limit(` or `.in(` bound. These are the promises the file makes in its
 *     header; this is what keeps them true after the next edit.
 *  2. PURE — searchTerm (the `.or()` filter-injection guard), todayIst, daysNeeded,
 *     parseDdMmYyyy, against fixed vectors.
 *  3. SCHEMA (live, GarmentS only) — every lookup runs against oxgqrffsrrcfahjevwsb
 *     through PostgREST with NO session. Postgres resolves names before privileges, so
 *     a wrong table or column fails here (42703 / 42P01) while a correct query is
 *     refused for access (42501) or answers empty. No service-role key is used.
 *  4. RLS (live) — those same no-session calls must return nothing: a refusal or an
 *     empty list, never a row. The order tools' functions (5007) refuse anon outright.
 *  5. ANSWERS (live, 2026-12-03) — the order functions run as the first Super Admin
 *     through the Management API (GarmentS PAT from .env.local), and must return the
 *     demo's known figures exactly: Unit 2's order count, pieces by month, late T&A
 *     steps, free capacity by the pieces/day rule. Then, INSIDE A TRANSACTION THAT
 *     ALWAYS ROLLS BACK, that same user is cut down to Unit 2 only and must be refused
 *     for Unit 3. The exact figures belong to the demo as seeded on 2026-12-03 (its
 *     dates are stored, not relative); a re-seed on another day is detected and the
 *     exact half reports SKIP while the rule checks still run.
 *
 * Refuses to run unless .env.local's Supabase URL is GarmentS's project.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import {
  countOrders,
  daysNeeded,
  findOrders,
  freeCapacity,
  getOrder,
  lateTaSteps,
  pendingApprovals,
  piecesByMonth,
  searchPurchaseOrders,
  searchTerm,
  stockOnHand,
  todayIst,
  unitCapacity,
  type Db,
  type LookupError,
} from "../lib/ai/ask/lookups";
import { parseDdMmYyyy } from "../lib/ai/capacity/types";

const ROOT = path.resolve(import.meta.dirname, "..");
const REF = "oxgqrffsrrcfahjevwsb";
const FORBIDDEN = "xcidbfgujrxginrgvbjw";

let pass = 0;
let failCount = 0;
const results: string[] = [];
function check(name: string, ok: boolean, detail = "") {
  if (ok) pass++;
  else failCount++;
  const line = `${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`;
  results.push(line);
  console.log(line);
}

// ── 1. static ────────────────────────────────────────────────────────────────
const src = readFileSync(path.join(ROOT, "lib/ai/ask/lookups.ts"), "utf8");
const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
check("static: no service-role client in lookups", !/createAdminClient|SERVICE_ROLE/.test(code));
check("static: no writes in lookups", !/\.(insert|update|upsert|delete)\s*\(/.test(code));
{
  // Each `.from(` statement must be bounded before its terminating `;`.
  const reads = code.split(/(?=\.from\()/).slice(1).map((s) => s.slice(0, s.indexOf(";") + 1 || undefined));
  const unbounded = reads.filter((r) => !/\.limit\(|\.in\(/.test(r));
  check(`static: every read is bounded (${reads.length} reads)`, unbounded.length === 0, unbounded.map((u) => u.slice(0, 60)).join(" | "));
}
const toolsSrc = readFileSync(path.join(ROOT, "lib/ai/ask/tools.ts"), "utf8");
check("static: exactly ten tools", (toolsSrc.match(/betaZodTool\(\{/g) ?? []).length === 10);
check("static: order tools read through the 5007 functions, not the GOA code", !/garment_order_amendments|"code"/.test(code) && /ask_find_orders/.test(code) && /ask_get_order/.test(code));
const routeSrc = readFileSync(path.join(ROOT, "app/api/ai/ask/route.ts"), "utf8");
check("static: route gives tools the session client", /buildAskTools\(db,/.test(routeSrc) && /const db = await createClient\(\)/.test(routeSrc) && !/createAdminClient/.test(routeSrc));
check("static: route is behind aiFeaturesEnabled()", /if \(!aiFeaturesEnabled\(\)\)/.test(routeSrc));

// ── 2. pure ──────────────────────────────────────────────────────────────────
check("searchTerm strips .or() syntax", searchTerm("a,b(c)*d") === "a b c d", JSON.stringify(searchTerm("a,b(c)*d")));
check("searchTerm keeps an RE No", searchTerm("RE/26-27/0001") === "RE/26-27/0001");
check("searchTerm: blank → null", searchTerm("  ,() ") === null);
check("searchTerm caps length at 60", (searchTerm("x".repeat(200)) ?? "").length === 60);
check("todayIst crosses midnight in IST", todayIst(new Date("2026-12-02T19:00:00Z")) === "2026-12-03");
check("daysNeeded 20000 pcs / 4000 a day = 5", daysNeeded(20000, 4000) === 5);
check("daysNeeded rounds UP to 0.1", daysNeeded(1000, 300) === 3.4, String(daysNeeded(1000, 300)));
check("daysNeeded exact division is not rounded up", daysNeeded(900, 300) === 3, String(daysNeeded(900, 300)));
check("daysNeeded with no pieces/day → null", daysNeeded(1000, 0) === null && daysNeeded(1000, null) === null);
check("parseDdMmYyyy 05/01/2027", parseDdMmYyyy("05/01/2027") === "2027-01-05");
check("parseDdMmYyyy rejects 31/02/2027", parseDdMmYyyy("31/02/2027") === null);
check("parseDdMmYyyy accepts ISO", parseDdMmYyyy("2027-01-05") === "2027-01-05");

// ── 3 & 4. live ──────────────────────────────────────────────────────────────
// Keys: .env.local if it holds them; otherwise ONLY the public anon key is read from
// the Management API with the GarmentS PAT (held in memory, never written). The
// service-role key is never fetched: Postgres resolves column names BEFORE it checks
// privileges, so a no-session call already tells a wrong column (42703 / 42P01 /
// PGRST2xx) from a right one the caller may not read (42501, or an empty answer).
const env = readFileSync(path.join(ROOT, ".env.local"), "utf8");
if (env.includes(FORBIDDEN)) {
  console.error("refusing: .env.local mentions Raagam's project");
  process.exit(2);
}
const val = (k: string) => env.match(new RegExp(`^${k}[ \t]*=[ \t]*"?([^"\r\n]*)"?[ \t]*$`, "m"))?.[1]?.trim() || undefined;
let url = val("NEXT_PUBLIC_SUPABASE_URL");
let anonKey = val("NEXT_PUBLIC_SUPABASE_ANON_KEY");
if (url && !url.includes(REF)) {
  console.error(`refusing: .env.local's Supabase URL is not ${REF}`);
  process.exit(2);
}
if (!url || !anonKey) {
  const pat = val("SUPABASE_GARMENTS_PAT");
  if (!pat) { console.error("no Supabase keys and no SUPABASE_GARMENTS_PAT — cannot run the live passes"); process.exit(2); }
  const api = `https://api.supabase.com/v1/projects/${REF}/api-keys`;
  const res = await fetch(api, { headers: { Authorization: `Bearer ${pat}` } });
  if (!res.ok) { console.error(`api-keys answered ${res.status}`); process.exit(2); }
  const keys = (await res.json()) as Array<{ name?: string; api_key?: string }>;
  anonKey = keys.find((k) => k.name === "anon")?.api_key;
  url = `https://${REF}.supabase.co`;
  if (!anonKey) { console.error("no anon key returned"); process.exit(2); }
  console.log("(.env.local holds no Supabase keys — using the project's public anon key, in memory only)");
}
const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } }) as unknown as Db;

type Probe = { name: string; run: (db: Db) => Promise<unknown>; rows: (r: unknown) => number };
const probes: Probe[] = [
  { name: "find_orders (no filter)", run: (db) => findOrders(db, {}), rows: (r) => (r as { orders: unknown[] }).orders.length },
  { name: "find_orders (units + words + status + dates)", run: (db) => findOrders(db, { units: ["U2"], query: "larkspur", status: "approved", delivery_to: "2027-03-31", limit: 5 }), rows: (r) => (r as { orders: unknown[] }).orders.length },
  { name: "get_order", run: (db) => getOrder(db, { re_no: "U2/RE/26-27/2101" }), rows: (r) => (r ? 1 : 0) },
  { name: "count_orders", run: (db) => countOrders(db, { units: ["U2"] }), rows: (r) => (r as { total: number }).total },
  { name: "pieces_by_month", run: (db) => piecesByMonth(db, {}), rows: (r) => (r as { total_pieces: number }).total_pieces },
  { name: "free_capacity", run: (db) => freeCapacity(db, {}), rows: (r) => (r as { units: unknown[] }).units.length },
  { name: "late_ta_steps", run: (db) => lateTaSteps(db, {}), rows: (r) => (r as { total_steps: number }).total_steps },
  { name: "pending_approvals", run: (db) => pendingApprovals(db, {}), rows: (r) => (r as { items: unknown[] }).items.length },
  { name: "search_purchase_orders (late only)", run: (db) => searchPurchaseOrders(db, { query: "cotton", late_only: true }), rows: (r) => (r as { purchase_orders: unknown[] }).purchase_orders.length },
  { name: "stock_on_hand", run: (db) => stockOnHand(db, { item_query: "cotton" }), rows: (r) => (r as { items: unknown[] }).items.length },
  {
    name: "unit_capacity (with qty)",
    run: (db) => unitCapacity(db, { quantity: 20000 }),
    rows: (r) => ((r as { available: boolean }).available ? (r as { units: unknown[] }).units.length : 0),
  },
];

/** A refusal that proves the query PARSED: the caller simply may not read it. */
const ACCESS_REFUSED = new Set(["42501", "PGRST301", "P0001", "28000"]);
for (const p of probes) {
  try {
    const r = await p.run(anon);
    const n = p.rows(r);
    check(`schema: ${p.name} parses`, true, "answered");
    check(`rls: ${p.name} with no session returns nothing`, n === 0, `${n} row(s)`);
  } catch (e) {
    const code = (e as LookupError).code;
    const parsed = !!code && ACCESS_REFUSED.has(code);
    check(`schema: ${p.name} parses`, parsed, `${code ?? "?"} ${(e as Error).message.slice(0, 120)}`);
    check(`rls: ${p.name} with no session is refused`, parsed, code ?? "");
  }
}

await answers();

console.log(`
check-ask-tools — ${pass} passed, ${failCount} failed.`);
process.exit(failCount ? 1 : 0);

// ── 5. answers (live, as a signed-in user; the last part rolled back) ────────
type FreeUnit = { unit: string; pieces_per_day: number; working_days: number; pieces_due: number; free_pieces: number };
type Answers = {
  anchor: string;
  u2: { total: number };
  u2_by_name: number;
  pbm: { months: { pieces: number }[] };
  pbm_plain: number[];
  late: { total_steps: number; orders: number; steps: { days_late: number }[] };
  free: { units: FreeUnit[] };
  wd_dec: number;
  find_re: number;
  u3_refused: string;
  u3_order_refused: string;
  u2_only_default: number;
  u2_only_units: string[];
};
async function answers() {
  const pat = val("SUPABASE_GARMENTS_PAT");
  if (!pat) {
    check("answers: SUPABASE_GARMENTS_PAT in .env.local", false, "needed to run the order functions as a signed-in user");
    return;
  }
  // One statement, one transaction, always ending in an exception: everything it
  // changed (the cut-down allocation) is rolled back, and the exception carries
  // the answers out. Nothing here can persist.
  const sql = `
do $ask$
declare
  admin uuid;
  u2 uuid := (select id from public.locations where code = 'U2');
  r jsonb := '{}';
  refused text;
begin
  select id into admin from public.profiles where is_super_admin order by created_at limit 1;
  if admin is null then raise exception 'ANSWERS_ERR|no Super Admin profile'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', admin, 'role', 'authenticated')::text, true);

  r := r || jsonb_build_object(
    'anchor', (select order_date from public.sales_orders where id = 'decade00-0000-4000-8000-100000000001'),
    'u2', public.ask_count_orders(array['U2']),
    'u2_by_name', public.ask_count_orders(array['Unit 2']) -> 'total',
    'pbm', public.ask_pieces_by_month(null, '2026-12-01', 6),
    'pbm_plain', (select jsonb_agg(x.p order by x.m) from (
        select g.m, coalesce((select sum(s.po_qty) from public.garment_order_amendments a
                                join public.sales_orders so on so.id = a.sales_order_id
                                join public.garment_order_amendment_styles s on s.amendment_id = a.id
                               where not a.is_draft and so.status <> 'cancelled'
                                 and date_trunc('month', a.delivery_date) = g.m), 0) p
          from generate_series('2026-12-01'::date, '2027-05-01', interval '1 month') g(m)) x),
    'late', public.ask_late_ta_steps(null, 50, '2026-12-03'),
    'free', public.ask_free_capacity(null, '2026-12-03', '2026-12-31'),
    'wd_dec', public.ask__working_days('2026-12-03', '2026-12-31', 6),
    'find_re', public.ask_find_orders(null, 'U2/RE/26-27/2101') -> 'total');

  -- Cut the same user down to Unit 2 only (rolled back below).
  update public.profiles set is_super_admin = false where id = admin;
  update public.user_access ua set all_locations = false
    from public.profiles p where p.id = admin and ua.user_email = lower(btrim(p.email));
  delete from public.user_access_locations l using public.profiles p
   where p.id = admin and l.user_email = lower(btrim(p.email)) and l.location_id <> u2;
  insert into public.user_access_locations (user_email, location_id)
    select lower(btrim(p.email)), u2 from public.profiles p where p.id = admin
    on conflict do nothing;
  -- No longer Super Admin, so orders:view must now be held like any user's.
  insert into public.user_permissions (user_email, module, action)
    select lower(btrim(p.email)), 'orders', 'view' from public.profiles p where p.id = admin
    on conflict do nothing;

  begin
    perform public.ask_count_orders(array['U3']);
    refused := 'NOT REFUSED';
  exception when others then
    refused := sqlstate || ' ' || sqlerrm;
  end;
  r := r || jsonb_build_object('u3_refused', refused);
  begin
    perform public.ask_get_order('U3/RE/26-27/0001');
    refused := 'NOT REFUSED';
  exception when others then
    refused := sqlstate || ' ' || sqlerrm;
  end;
  r := r || jsonb_build_object('u3_order_refused', refused,
                               'u2_only_default', public.ask_count_orders(null) -> 'total',
                               'u2_only_units', public.ask_pieces_by_month(null, '2026-12-01', 1) -> 'units');
  raise exception 'ANSWERS|%', r;
end $ask$;`;
  const res = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${pat}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: sql }),
  });
  const text = await res.text();
  let message = text;
  try {
    message = String((JSON.parse(text) as { message?: string }).message ?? text);
  } catch {
    /* not JSON: report the raw body below */
  }
  const m = /ANSWERS\|(\{[\s\S]*\})\s*\nCONTEXT/.exec(message);
  if (!m) {
    check("answers: functions ran", false, message.slice(0, 300));
    return;
  }
  const a = JSON.parse(m[1]) as Answers;
  check("answers: functions ran (and the cut-down allocation rolled back)", true);

  // Rules: hold whatever day the demo was seeded.
  const pbm = a.pbm.months.map((x) => x.pieces);
  check("answers: pieces_by_month agrees with a plain SQL sum", JSON.stringify(pbm) === JSON.stringify(a.pbm_plain), `${pbm} vs ${a.pbm_plain}`);
  const ruleOk = a.free.units.every((u) => u.free_pieces === u.pieces_per_day * u.working_days - u.pieces_due);
  check("answers: free = pieces/day × working days − pieces due, every unit", ruleOk);
  check("answers: 3 Dec–31 Dec 2026 is 24 working days Mon–Sat (Christmas off)", a.wd_dec === 24, String(a.wd_dec));
  check("answers: 'Unit 2' by name = 'U2' by code", a.u2_by_name === a.u2.total);
  check("answers: find_orders matches a real RE No", a.find_re === 1, String(a.find_re));
  check("answers: a U2-only user is refused for U3", /^42501 .*U3/.test(a.u3_refused), a.u3_refused);
  check("answers: a U2-only user is refused a U3 order", /^42501 .*U3/.test(a.u3_order_refused), a.u3_order_refused);
  check("answers: a U2-only user sees only U2 by default", JSON.stringify(a.u2_only_units) === '["U2"]', JSON.stringify(a.u2_only_units));

  // Exact figures: the demo as seeded on 2026-12-03 (scripts/generate-garments-demo.mjs).
  if (a.anchor !== "2026-07-23") {
    results.push(`SKIP  answers: exact demo figures — the demo was seeded on another day (anchor ${a.anchor})`);
    console.log(results.at(-1));
    return;
  }
  check("demo: Unit 2 has 13 orders", a.u2.total === 13, String(a.u2.total));
  check("demo: a U2-only user's default count is Unit 2's 13", a.u2_only_default === 13, String(a.u2_only_default));
  check("demo: pieces Dec 2026–May 2027 = 23300/88100/39500/54850/41500/44850",
    JSON.stringify(pbm) === JSON.stringify([23300, 88100, 39500, 54850, 41500, 44850]), pbm.join("/"));
  check("demo: late T&A on 03/12/2026 = 10 steps on 7 orders", a.late.total_steps === 10 && a.late.orders === 7, `${a.late.total_steps} on ${a.late.orders}`);
  check("demo: late steps sorted most late first", a.late.steps.every((x, i, xs) => i === 0 || xs[i - 1].days_late >= x.days_late));
  const free = Object.fromEntries(a.free.units.map((u) => [u.unit, u.free_pieces]));
  check("demo: free pieces 03–31/12/2026 HO 57600 · U2 23300 · U3 200 (U3 tight)",
    free.HO === 57600 && free.U2 === 23300 && free.U3 === 200, JSON.stringify(free));
}
