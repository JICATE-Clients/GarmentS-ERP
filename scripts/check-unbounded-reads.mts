/**
 * check:unbounded-reads — a database read with NO FILTER AND NO LIMIT is a read of the WHOLE TABLE,
 * and PostgREST hands back at most 1000 rows of it, in no fixed order, without an error.
 *
 * Why this exists (user 2026-11-21, RE 0038): the budget pull read all of
 * `material_bom_amendment_requirements` and kept its own order's rows in code. The table passed 1000
 * rows (1129), the read silently returned 1000 of them, and budget 31 lost every accessory line of
 * its order — no error, no warning, a budget that simply had nothing in it. The read had been correct
 * for months; it broke only because the table grew. Every whole-table read is that bug, waiting for
 * its table to grow.
 *
 * WHAT IT FLAGS: a `.from("<table>")…select(…)` chain (a read — not insert / update / upsert / delete)
 * that carries none of: a filter (`.eq .neq .in .is .not .or .match .filter .gt .gte .lt .lte .like
 * .ilike .contains .containedBy .overlaps .textSearch`), a bound (`.limit .range .single
 * .maybeSingle`), or `count: "exact", head: true` (a count, no rows).
 *
 * WHAT IS ALLOWED: a table that is small BY NATURE — a lookup or a master that cannot reach 1000
 * rows in this business — declared in SMALL below WITH A REASON, the same shape as check:embeds'
 * declared table. Anything else is fixed at the call site (narrow it by the ids it is for), or
 * carries a `// unbounded-read: exempt -- <reason>` comment within the 3 lines above the `.from(`.
 * A table that grows (orders, BOM rows, stock, documents) is never declared small.
 *
 * THE BASELINE. On 2026-11-21 the scan found ~385 such reads of tables that were all under 1000 rows
 * that day (the largest, T&A activities, 407) — mostly master lists behind pickers. The ones on tables
 * that grow per order (T&A, work flow, combos, CAD versions, PO lines, sample processes, mixings) were
 * moved onto `fetchAll` (lib/supabase/fetch-all.ts — pages of 1000 in a stable order) the same day.
 * The rest are RECORDED in scripts/unbounded-reads-baseline.txt as `file|table|count`: the check fails
 * only on a read that is NOT in it (a new one, or a second one in the same file). The baseline only ever
 * shrinks — fix a read, then `--write-baseline`. Never add to it by hand to make a new read pass.
 *
 * Run: `node --experimental-strip-types scripts/check-unbounded-reads.mts` (npm run check:unbounded-reads).
 * `--list` prints every unbounded read with its status; `--write-baseline` rewrites the baseline from today.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const DIRS = ["app", "lib", "components"];

/** Tables that cannot reach 1000 rows here, each with why. Add with care: a growing table never goes here. */
const SMALL: Record<string, string> = {
  config_lookups: "lookup values (stages, sizes, kinds) — a few hundred at most",
  uoms: "units of measure",
  currencies: "currencies",
  countries: "countries (~250)",
  states: "Indian states",
  locations: "the units (HO / U2 / U3)",
  roles: "roles",
  permissions: "permission keys",
  role_permissions: "role × permission grid — bounded by roles × keys",
  processes: "the process master",
  process_sub_categories: "sub-processes of the process master",
  process_fabric_stages: "process × stage map",
  item_classes: "item classes (7)",
  categories: "item categories",
  sub_categories: "item sub-categories",
  stores: "stores, a handful per unit",
  departments: "departments",
  designations: "designations",
  app_rules: "admin rules",
  notification_event_settings: "one row per declared alert",
  approval_flows: "approval flow definitions",
  approval_flow_steps: "steps of the approval flows",
  cost_heads: "budget cost heads",
  ports: "ports",
  payment_terms: "payment terms",
  delivery_terms: "delivery terms",
  levies: "levies",
  hsn_codes: "HSN master",
  gst_rates: "GST rates",
  components: "garment components master",
  size_groups: "size groups",
  seasons: "seasons",
  brands: "brands",
  cmt_processes: "CMT operations master",
  stage_masters: "stage master",
};

const FILTERS = /\.(eq|neq|in|is|not|or|match|filter|gt|gte|lt|lte|like|ilike|contains|containedBy|overlaps|textSearch|limit|range|single|maybeSingle)\s*\(/;
const WRITES = /\.(insert|update|upsert|delete)\s*\(/;

type Hit = { file: string; line: number; table: string; allowed: string | null };

function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
  }
}

/** The chained expression starting at `.from(` — up to the statement's end at bracket depth 0. */
function chainAt(src: string, start: number): string {
  let depth = 0;
  let i = start;
  let inStr: string | null = null;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (ch === "\\") i++;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") inStr = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (depth === 0) break;
      depth--;
    } else if ((ch === ";" || ch === ",") && depth === 0) break;
  }
  return src.slice(start, i);
}

const hits: Hit[] = [];
const files: string[] = [];
for (const d of DIRS) walk(join(ROOT, d), files);
for (const f of files) {
  const src = readFileSync(f, "utf8");
  const re = /\.from\(\s*["'`]([a-z0-9_]+)["'`]\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const chain = chainAt(src, m.index);
    if (!/\.select\s*\(/.test(chain)) continue; // not a read
    if (WRITES.test(chain)) continue; // a write that returns its rows
    if (FILTERS.test(chain)) continue;
    if (/head:\s*true/.test(chain)) continue; // a count
    const line = src.slice(0, m.index).split("\n").length;
    const above = src.split("\n").slice(Math.max(0, line - 4), line).join("\n");
    if (/unbounded-read:\s*exempt\s*--\s*\S/.test(above)) continue;
    const table = m[1];
    hits.push({ file: relative(ROOT, f).replace(/\\/g, "/"), line, table, allowed: SMALL[table] ?? null });
  }
}

const BASELINE = join(ROOT, "scripts", "unbounded-reads-baseline.txt");
const keyOf = (h: Hit) => `${h.file}|${h.table}`;
const counts = new Map<string, number>();
for (const h of hits) if (!h.allowed) counts.set(keyOf(h), (counts.get(keyOf(h)) ?? 0) + 1);

if (process.argv.includes("--write-baseline")) {
  const body = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([k, n]) => `${k}|${n}`).join("\n");
  writeFileSync(BASELINE, `# check:unbounded-reads baseline — file|table|count. Only ever shrinks; see the script header.\n${body}\n`);
  console.log(`check:unbounded-reads — baseline written: ${counts.size} file·table pair(s), ${[...counts.values()].reduce((t, n) => t + n, 0)} read(s).`);
  process.exit(0);
}
const base = new Map<string, number>();
if (existsSync(BASELINE)) {
  for (const l of readFileSync(BASELINE, "utf8").split(/\r?\n/)) {
    if (!l.trim() || l.startsWith("#")) continue;
    const [file, table, n] = l.split("|");
    base.set(`${file}|${table}`, Number(n));
  }
}
const seen = new Map<string, number>();
const list = process.argv.includes("--list");
const bad: Hit[] = [];
for (const h of hits) {
  if (h.allowed) continue;
  const k = keyOf(h);
  seen.set(k, (seen.get(k) ?? 0) + 1);
  if ((seen.get(k) ?? 0) > (base.get(k) ?? 0)) bad.push(h);
}
if (list) for (const h of hits) console.log(`${h.allowed ? "ok  " : bad.includes(h) ? "FAIL" : "base"} ${h.table.padEnd(42)} ${h.file}:${h.line}`);
if (bad.length) {
  if (!list) for (const h of bad) console.log(`FAIL ${h.table.padEnd(42)} ${h.file}:${h.line}`);
  console.log(
    `\ncheck:unbounded-reads — ${bad.length} read(s) of a whole table with no filter and no limit. PostgREST returns at most 1000 rows, ` +
      `silently: narrow each by the ids it is for, declare a small-by-nature table in SMALL with its reason, or mark it ` +
      `"// unbounded-read: exempt -- <reason>".`,
  );
  process.exit(1);
}
const pending = [...counts.values()].reduce((t, n) => t + n, 0);
console.log(`check:unbounded-reads — ok: no new whole-table read (${pending} recorded in the baseline still to page, ${hits.length - pending} of small-by-nature tables).`);
