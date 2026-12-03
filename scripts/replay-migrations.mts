/**
 * replay-migrations — build GarmentS's database by running this repo's own
 * supabase/migrations/*.sql, in filename order, against GarmentS's project ONLY.
 * (2026-12-02, user: "forget copying from Raagam … replay this repo's own files".)
 *
 * Goes through the Supabase Management API
 *   POST https://api.supabase.com/v1/projects/<ref>/database/query
 * with SUPABASE_GARMENTS_PAT from .env.local. The token is read from the file and
 * never printed, logged or written anywhere.
 *
 * THE REF IS HARD-CODED and every request URL is asserted against it, so no flag,
 * env var or typo can aim this at another project. Raagam's ref is refused by name.
 *
 *   npx tsx scripts/replay-migrations.mts --dry-run   list what would run; no requests
 *   npx tsx scripts/replay-migrations.mts             replay; resumes; STOPS at first failure
 *   npx tsx scripts/replay-migrations.mts --skip <file> "<reason>"
 *                                                     mark one file skipped (after the user's OK)
 *   npx tsx scripts/replay-migrations.mts --report    counts, anon-grant check, rows per table
 *   npx tsx scripts/replay-migrations.mts --record    write the ledger (supabase_migrations)
 *   npx tsx scripts/replay-migrations.mts --compare   schema fingerprint vs Raagam (scripts/raagam-schema-baseline.json)
 *
 * Progress: scripts/out/replay-progress.json (git-ignored) — each applied file with
 * the sha256 it had when applied. A file edited AFTER it was applied stops the run,
 * because "applied" no longer describes what is in the repo.
 * Log:      scripts/out/replay-log.txt
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const REF = "oxgqrffsrrcfahjevwsb"; // GarmentS ERP — the ONLY project this script may touch
const FORBIDDEN_REFS = ["xcidbfgujrxginrgvbjw"]; // Raagam Roja — never
const API = `https://api.supabase.com/v1/projects/${REF}/database/query`;

const ROOT = path.resolve(import.meta.dirname, "..");
const MIG_DIR = path.join(ROOT, "supabase", "migrations");
const OUT_DIR = path.join(ROOT, "scripts", "out");
const PROGRESS = path.join(OUT_DIR, "replay-progress.json");
const LOG = path.join(OUT_DIR, "replay-log.txt");

type Progress = {
  ref: string;
  done: Record<string, { sha: string; at: string; ms: number; override?: boolean }>;
  skipped: Record<string, { reason: string; at: string }>;
  lastFailure?: { file: string; status: number; error: string; at: string };
  /** set aside: failed only because `name` did not exist yet (see missingName) */
  deferred?: Record<string, { code: string; name: string; error: string; at: string }>;
};

// ── guards ────────────────────────────────────────────────────────────────────
function assertTarget(url: string) {
  if (!url.includes(`/projects/${REF}/`)) throw new Error(`refusing: request URL does not name ${REF}`);
  for (const bad of FORBIDDEN_REFS) if (url.includes(bad)) throw new Error(`refusing: URL names forbidden project ${bad}`);
}

function readPat(): string {
  const envFile = path.join(ROOT, ".env.local");
  if (!existsSync(envFile)) throw new Error(".env.local not found");
  const text = readFileSync(envFile, "utf8");
  for (const bad of FORBIDDEN_REFS) {
    if (text.includes(bad)) throw new Error(`refusing: .env.local mentions forbidden project ${bad}`);
  }
  const m = text.match(/^SUPABASE_GARMENTS_PAT\s*=\s*"?([^"\r\n]+)"?\s*$/m);
  if (!m || !m[1].trim()) throw new Error("SUPABASE_GARMENTS_PAT is not set in .env.local");
  return m[1].trim();
}

// ── io ────────────────────────────────────────────────────────────────────────
function log(line: string) {
  const stamped = `${new Date().toISOString()}  ${line}`;
  console.log(line);
  appendFileSync(LOG, stamped + "\n");
}

function loadProgress(): Progress {
  if (!existsSync(PROGRESS)) return { ref: REF, done: {}, skipped: {} };
  const p = JSON.parse(readFileSync(PROGRESS, "utf8")) as Progress;
  if (p.ref !== REF) throw new Error(`progress file belongs to ${p.ref}, not ${REF}`);
  return p;
}
function saveProgress(p: Progress) {
  writeFileSync(PROGRESS, JSON.stringify(p, null, 2));
}

function migrationFiles(): string[] {
  // .sql only — anything else in the folder (a stackdump, a note) is not a migration.
  return readdirSync(MIG_DIR).filter((f) => f.endsWith(".sql")).sort();
}

// ── the order Raagam's database was really built in ─────────────────────────
// The NUMBERS are not the order the files ran in, two ways (both found by this replay):
//
// 1. Files were written out of number order. 0218_masters_config (creates
//    config_lookups) was committed 2026-07-02; 0124_orders_styles, which needs it,
//    on 07-11 ("apply migrations 0122–0274"). 206 of 902 files were committed after
//    a higher-numbered one. So steps run in the order each file FIRST ENTERED GIT —
//    the commit time of its add — filename breaking ties inside one commit. A
//    renamed file keeps its original's time (0835 ran on Raagam as 0823).
//
// 2. The folder is not the whole history. Commit 0909c630 (2026-07-21, "rollback:
//    remove entire Planning + Process Planning modules") deleted 27 migrations that
//    had already run — 0007_planning created `budgets`, which 0008 still references
//    — and added 0332_drop_planning_module.sql, which was RUN after 0340. The 27 are
//    replayed from git as `retired/<name>` (never restored to the folder, so a merge
//    from Raagam has nothing to conflict with), and the drop lands after them by its
//    own commit time. These 27 are the only migrations ever deleted here.
//
// A file with no add commit (it arrived through a merge) takes the time of the file
// numbered just before it, so it stays in its own neighbourhood.
const ROLLBACK_COMMIT = "0909c630";
const ROLLBACK_DROP = "0332_drop_planning_module.sql";

type Step = { key: string; read: () => string; raw: () => string; override?: boolean };
// LF ALWAYS. core.autocrlf=true checks the migrations out with CRLF; the repo blobs
// (and Raagam, whose bodies later migrations text-patch with E'\n' anchors) are LF.
// Sent as CRLF, every function body is stored with \r and 0718b-style anchors miss
// (overnight decision M, 2026-12-02). raw() is kept for the sha of steps applied before.
const lf = (s: string) => s.replace(/\r\n/g, "\n");
const step_ = (key: string, raw: () => string, override?: boolean): Step =>
  ({ key, raw, read: () => lf(raw()), ...(override ? { override } : {}) });
const OVERRIDE_DIR = path.join(ROOT, "supabase", "replay-overrides");

function git(args: string[]): string {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
}

/** basename → unix time of the commit that first added it (renames inherit). */
function firstAdded(): Map<string, number> {
  const out = git(["log", "--reverse", "--date-order", "--diff-filter=AR", "-M", "--name-status",
    "--format=@@%ct", "--", "supabase/migrations"]);
  const first = new Map<string, number>();
  let t = 0;
  for (const line of out.split("\n")) {
    if (line.startsWith("@@")) { t = Number(line.slice(2)); continue; }
    const parts = line.split("\t");
    if (parts[0] === "A") {
      const b = path.basename(parts[1]);
      if (!first.has(b)) first.set(b, t);
    } else if (parts[0]?.startsWith("R")) {
      const oldB = path.basename(parts[1]), newB = path.basename(parts[2]);
      if (!first.has(newB)) first.set(newB, first.get(oldB) ?? t);
    }
  }
  return first;
}

function replayPlan(): Step[] {
  const current = migrationFiles();
  const currentSet = new Set(current);
  if (!currentSet.has(ROLLBACK_DROP)) throw new Error(`${ROLLBACK_DROP} is missing from supabase/migrations`);
  const retiredNames = git(["ls-tree", "--name-only", `${ROLLBACK_COMMIT}^`, "supabase/migrations/"])
    .split("\n").map((l) => l.trim()).filter((l) => l.endsWith(".sql")).map((l) => path.basename(l))
    .filter((f) => !currentSet.has(f));

  const first = firstAdded();
  const all = [...current, ...retiredNames].sort();
  let prev = 0;
  const timeOf = new Map<string, number>();
  for (const f of all) {
    const t = first.get(f) ?? prev; // no add commit → the time of the file numbered before it
    timeOf.set(f, t);
    prev = t;
  }

  const retiredSet = new Set(retiredNames);
  return all
    .sort((a, b) => timeOf.get(a)! - timeOf.get(b)! || a.localeCompare(b))
    .map((f): Step => {
      if (retiredSet.has(f)) {
        return step_(`retired/${f}`, () => git(["show", `${ROLLBACK_COMMIT}^:supabase/migrations/${f}`]));
      }
      // A GarmentS-only override (supabase/replay-overrides/<same name>) runs INSTEAD of
      // the shared file, which stays untouched so merges from Raagam stay clean. Only
      // for a user-approved, data-only difference where Raagam was fixed by hand;
      // each override's header says why.
      const override = path.join(OVERRIDE_DIR, f);
      if (existsSync(override)) return step_(f, () => readFileSync(override, "utf8"), true);
      return step_(f, () => readFileSync(path.join(MIG_DIR, f), "utf8"));
    });
}
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

// ── api ───────────────────────────────────────────────────────────────────────
async function query(pat: string, sql: string, readOnly = false): Promise<{ ok: true; rows: unknown } | { ok: false; status: number; error: string }> {
  assertTarget(API);
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(API, {
      method: "POST",
      headers: { Authorization: `Bearer ${pat}`, "Content-Type": "application/json" },
      body: JSON.stringify(readOnly ? { query: sql, read_only: true } : { query: sql }),
    });
    // Only a rate-limit is retried: the request was refused before running, so a
    // retry cannot apply anything twice. A 5xx may have run part-way — never retried.
    if (res.status === 429 && attempt <= 6) {
      const wait = 2000 * attempt;
      log(`  rate-limited, waiting ${wait / 1000}s`);
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    const body = await res.text();
    if (res.ok) {
      try { return { ok: true, rows: JSON.parse(body) }; } catch { return { ok: true, rows: body }; }
    }
    let error = body;
    try { error = (JSON.parse(body) as { message?: string }).message ?? body; } catch { /* raw body */ }
    return { ok: false, status: res.status, error: error.slice(0, 4000) };
  }
}

async function rowsOf(pat: string, sql: string, readOnly = true): Promise<Record<string, unknown>[]> {
  const r = await query(pat, sql, readOnly);
  if (!r.ok) throw new Error(`query failed (${r.status}): ${r.error}`);
  return Array.isArray(r.rows) ? (r.rows as Record<string, unknown>[]) : [];
}

// ── modes ─────────────────────────────────────────────────────────────────────
async function replay(dryRun: boolean) {
  const p = loadProgress();
  const steps = replayPlan();
  const byKey = new Map(steps.map((s) => [s.key, s]));

  // A file changed after it was applied: stop, the ledger would be lying.
  for (const f of Object.keys(p.done)) {
    const step = byKey.get(f);
    if (step && sha(step.read()) !== p.done[f].sha && sha(step.raw()) !== p.done[f].sha) {
      throw new Error(`${f} was edited after it was applied — decide what to do before continuing`);
    }
  }

  const todo = steps.filter((s) => !p.done[s.key] && !p.skipped[s.key]);
  const retiredCount = steps.filter((s) => s.key.startsWith("retired/")).length;
  log(`${steps.length} steps (${retiredCount} retired, from git) · ${Object.keys(p.done).length} applied · ${Object.keys(p.skipped).length} skipped · ${todo.length} to run`);
  if (dryRun) {
    const keys = steps.map((s) => s.key);
    const show = (from: number, to: number) =>
      keys.slice(Math.max(0, from), to).forEach((k, i) => console.log(`  ${String(Math.max(0, from) + i + 1).padStart(4)}  ${p.done[k] ? "done " : "     "}${k}`));
    console.log("\n  start:"); show(0, 10);
    const d = keys.indexOf(ROLLBACK_DROP);
    console.log("\n  around the rollback drop:"); show(d - 4, d + 4);
    const pending = todo.map((s) => s.key);
    for (const k of ["0218_masters_config.sql", "0124_orders_styles.sql"]) {
      console.log(`  ${k}: step ${keys.indexOf(k) + 1}${pending.includes(k) ? "" : " (done)"}`);
    }
    console.log("\n  next to run:"); pending.slice(0, 6).forEach((k) => console.log(`        ${k}`));
    console.log("\n  end:"); show(keys.length - 3, keys.length);
    return;
  }

  const pat = readPat();
  p.deferred ??= {};
  const deferred = p.deferred;
  const order = new Map(steps.map((s, i) => [s.key, i]));

  // ok → applied; "deferred" → set aside, waiting on a name; never returns on a hard failure.
  const attempt = async (step: Step, retry: boolean): Promise<"ok" | "deferred"> => {
    const f = step.key;
    const sql = step.read();
    const t0 = Date.now();
    const r = await query(pat, sql);
    const ms = Date.now() - t0;
    const tag = (retry ? "retry " : "") + (step.override ? "OVERRIDE " : "");
    if (r.ok) {
      p.done[f] = { sha: sha(sql), at: new Date().toISOString(), ms, ...(step.override ? { override: true } : {}) };
      delete deferred[f];
      delete p.lastFailure;
      saveProgress(p);
      log(`ok      ${tag}${f}  (${ms} ms)`);
      return "ok";
    }
    // A MANUAL set-aside (--defer) waits on rows another file seeds; a retry that
    // fires early (some other file mentioned the name) stays set aside, not a stop.
    const manual = deferred[f]?.code === "manual" ? { code: "manual", name: deferred[f].name } : null;
    const missing = missingName(r.error) ?? manual;
    if (missing) {
      deferred[f] = { ...missing, error: r.error.split("\n")[0], at: new Date().toISOString() };
      saveProgress(p);
      log(`DEFER   ${tag}${f}  — waits on ${missing.name} (${missing.code})`);
      return "deferred";
    }
    p.lastFailure = { file: f, status: r.status, error: r.error, at: new Date().toISOString() };
    saveProgress(p);
    log(`FAILED  ${tag}${f}  (${r.status}, ${ms} ms)`);
    log(`  ${r.error}`);
    console.log(`\nStopped. Fix ${f} or skip it (--skip ${f} "<reason>"), then re-run to resume.`);
    process.exit(1);
  };

  // After a step succeeds, retry every set-aside file waiting on a name that step's
  // SQL mentions — and, when one of those succeeds, the files waiting on IT.
  const retryWaiting = async (sqlText: string) => {
    const lower = sqlText.toLowerCase();
    const ready = Object.keys(deferred)
      .filter((k) => lower.includes(deferred[k].name))
      .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
    for (const k of ready) {
      const step = byKey.get(k);
      if (!step || !deferred[k]) continue;
      if ((await attempt(step, true)) === "ok") await retryWaiting(step.read());
    }
  };

  // Set-aside files from an earlier run: their dependency may already be applied.
  for (const k of Object.keys(deferred).sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))) {
    const step = byKey.get(k);
    if (step && (await attempt(step, true)) === "ok") await retryWaiting(step.read());
  }

  for (const step of todo) {
    if (deferred[step.key] || p.done[step.key]) continue;
    if ((await attempt(step, false)) === "ok") await retryWaiting(step.read());
  }

  const left = Object.keys(deferred);
  if (left.length) {
    log(`\nSTILL WAITING — ${left.length} file(s) whose dependency never appeared:`);
    for (const k of left) log(`  ${k}  — ${deferred[k].error}`);
    console.log(`\nStopped. Each needs a decision (fix, or --skip <file> "<reason>").`);
    process.exit(1);
  }
  log(`done — ${Object.keys(p.done).length} applied, ${Object.keys(p.skipped).length} skipped`);
}

// A failure that means "something this file needs does not exist YET". Anything else
// (syntax, duplicate, permission …) returns null and stops the run for a person.
// The name is lower-cased and later matched against the text of succeeding files.
function missingName(error: string): { code: string; name: string } | null {
  const code = error.match(/ERROR:\s+([0-9A-Z]{5}):/)?.[1];
  if (!code) return null;
  const msg = error.slice(error.indexOf(code) + 6);
  const ident = (m: RegExpMatchArray | null) => m?.[1]?.split(".").pop()?.replace(/"/g, "").toLowerCase();
  let name: string | undefined;
  if (code === "42P01") name = ident(msg.match(/relation "([^"]+)" does not exist/));
  else if (code === "42703") name = ident(msg.match(/column "?([\w.]+)"? (?:of relation "[^"]+" )?does not exist/));
  else if (code === "42883") name = ident(msg.match(/function ([\w."]+)\(/));
  else if (code === "42704") name = ident(msg.match(/"([^"]+)"/));
  return name ? { code, name } : null;
}

// Set a file aside by hand until a later step whose SQL mentions `name` succeeds —
// for a dependency on ROWS another file seeds, which no error code names.
function deferBy(file: string | undefined, name: string | undefined) {
  if (!file || !name) throw new Error('usage: --defer <file.sql> <name-a-later-file-mentions>');
  if (!replayPlan().some((s) => s.key === file)) throw new Error(`${file} is not a replay step`);
  const p = loadProgress();
  p.deferred ??= {};
  p.deferred[file] = { code: "manual", name: name.toLowerCase(), error: p.lastFailure?.file === file ? p.lastFailure.error.split("\n")[0] : "set aside by hand", at: new Date().toISOString() };
  if (p.lastFailure?.file === file) delete p.lastFailure;
  saveProgress(p);
  log(`DEFER   ${file}  — set aside by hand, waits on ${name}`);
}

function skip(file: string | undefined, reason: string | undefined) {
  if (!file || !reason) throw new Error('usage: --skip <file.sql> "<reason>"');
  if (!replayPlan().some((s) => s.key === file)) throw new Error(`${file} is not a replay step (use retired/<name> for a retired one)`);
  const p = loadProgress();
  p.skipped[file] = { reason, at: new Date().toISOString() };
  if (p.lastFailure?.file === file) delete p.lastFailure;
  if (p.deferred?.[file]) delete p.deferred[file];
  saveProgress(p);
  log(`skipped ${file} — ${reason}`);
}

async function report() {
  const pat = readPat();
  const [counts] = await rowsOf(pat, `
    select
      (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p')) as tables,
      (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('v','m')) as views,
      (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
         and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')) as functions,
      (select count(*) from pg_policies where schemaname='public') as policies_public,
      (select count(*) from pg_policies where schemaname='storage') as policies_storage,
      (select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
         where n.nspname in ('public','auth','storage') and not t.tgisinternal) as triggers,
      (select count(*) from storage.buckets) as buckets,
      (select count(*) from auth.users) as auth_users`);
  console.log("\n== counts"); console.table([counts]);

  // check-anon-grants.sql holds two statements; the API returns only the last
  // statement's rows, so each runs on its own.
  const checkSql = readFileSync(path.join(ROOT, "scripts", "check-anon-grants.sql"), "utf8")
    .split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
  const statements = checkSql.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean);
  let hits = 0;
  console.log("\n== scripts/check-anon-grants.sql");
  for (const [i, s] of statements.entries()) {
    const rows = await rowsOf(pat, s);
    hits += rows.length;
    console.log(`  statement ${i + 1}: ${rows.length} row(s)`);
    if (rows.length) console.table(rows);
  }
  console.log(hits === 0 ? "  PASS — 0 rows" : `  FAIL — ${hits} row(s)`);

  const filled = await rowsOf(pat, `
    select table_name,
           (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', table_name), false, true, '')))[1]::text::int as rows
    from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
    order by 2 desc, 1`);
  const nonEmpty = filled.filter((r) => Number(r.rows) > 0);
  console.log(`\n== tables holding rows after the replay (${nonEmpty.length} of ${filled.length})`);
  console.table(nonEmpty);
  writeFileSync(path.join(OUT_DIR, "replay-seeded-tables.json"), JSON.stringify(nonEmpty, null, 2));
}

// Same query as the user ran on Raagam (scripts/schema-fingerprint.sql), read-only
// here, compared row by row with scripts/raagam-schema-baseline.json. For a row
// that differs, GarmentS's full name list is written to scripts/out/garments-<row>.txt
// — Raagam's side is only hashes, so the matching list there is one read-only
// query the user runs (printed below) and pastes back for the exact diff.
const NAME_LISTS: Record<string, string> = {
  tables: `select c.relname s from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p')`,
  columns: `select c.relname||'.'||a.attname||':'||format_type(a.atttypid,a.atttypmod) s from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped where n.nspname='public' and c.relkind in ('r','p')`,
  functions: `select p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' s from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')`,
  views: `select c.relname s from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('v','m')`,
  triggers: `select c.relname||'.'||tg.tgname s from pg_trigger tg join pg_class c on c.oid=tg.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not tg.tgisinternal`,
  policies: `select tablename||'.'||policyname s from pg_policies where schemaname='public'`,
  indexes: `select indexname s from pg_indexes where schemaname='public'`,
  types: `select t2.typname s from pg_type t2 join pg_namespace n on n.oid=t2.typnamespace where n.nspname='public' and t2.typtype in ('e','d','c') and not exists (select 1 from pg_class c where c.reltype=t2.oid)`,
  storage_policies: `select policyname s from pg_policies where schemaname='storage'`,
  buckets: `select id s from storage.buckets`,
  realtime_tables: `select schemaname||'.'||tablename s from pg_publication_tables where pubname='supabase_realtime'`,
  extensions: `select extname s from pg_extension`,
  // Definition rows: one line per object, name + md5 of its rule/code, so the two
  // sides' lists diff down to exactly which policy or function has a different body.
  policy_defs: `select tablename||'.'||policyname||' '||md5(cmd||':'||coalesce(qual,'')||':'||coalesce(with_check,'')) s from pg_policies where schemaname='public'`,
  function_defs: `select p.proname||'('||pg_get_function_identity_arguments(p.oid)||') '||md5(replace(pg_get_functiondef(p.oid), chr(13), '')) s from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind in ('f','p') and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')`,
};

async function compare() {
  const pat = readPat();
  const baseline = JSON.parse(readFileSync(path.join(ROOT, "scripts", "raagam-schema-baseline.json"), "utf8")) as {
    rows: Record<string, { n: number; fp: string | null }>;
  };
  const ours = [
    ...(await rowsOf(pat, readFileSync(path.join(ROOT, "scripts", "schema-fingerprint.sql"), "utf8"))),
    ...(await rowsOf(pat, readFileSync(path.join(ROOT, "scripts", "schema-fingerprint-defs.sql"), "utf8"))),
  ];
  const table: Record<string, unknown>[] = [];
  const differing: string[] = [];
  for (const r of ours) {
    const k = String(r.k);
    const theirs = baseline.rows[k];
    const same = theirs && Number(r.n) === theirs.n && (r.fp ?? null) === theirs.fp;
    if (!same) differing.push(k);
    table.push({ row: k, raagam: theirs?.n, garments: Number(r.n), diff: Number(r.n) - (theirs?.n ?? 0), match: same ? "identical" : "DIFFER" });
  }
  console.table(table);
  for (const k of differing) {
    const list = NAME_LISTS[k];
    if (!list) continue;
    const names = (await rowsOf(pat, `${list} order by 1`)).map((x) => String(x.s));
    writeFileSync(path.join(OUT_DIR, `garments-${k}.txt`), names.join("\n") + "\n");
    console.log(`\n${k}: GarmentS's ${names.length} lines → scripts/out/garments-${k}.txt`);
    console.log(`  On Raagam (read-only):  set transaction read only; ${list} order by 1;`);
  }
  if (!differing.length) console.log("\nEvery row identical to Raagam.");
}

async function record() {
  // Ledger in the Supabase CLI's own shape. VERSION = the file name without .sql:
  // this repo has 20+ numeric prefixes used twice (0035, 0256 …), and the CLI's
  // version is the primary key, so the bare number cannot identify a file here.
  // Retired steps keep their `retired/` prefix: they ran, but are not in the folder.
  const p = loadProgress();
  const applied = Object.keys(p.done).sort();
  if (!applied.length) throw new Error("nothing applied yet");
  const pat = readPat();
  const values = applied
    .map((f) => {
      const stem = f.replace(/\.sql$/, "");
      const name = stem.replace(/^(retired\/)?[0-9]+_/, "$1");
      return `(${lit(stem)}, ${lit(name)})`;
    })
    .join(",\n");
  const r = await query(pat, `
    create schema if not exists supabase_migrations;
    create table if not exists supabase_migrations.schema_migrations (
      version text primary key, statements text[], name text
    );
    insert into supabase_migrations.schema_migrations (version, name) values
    ${values}
    on conflict (version) do nothing;
    select count(*) as recorded from supabase_migrations.schema_migrations;`);
  if (!r.ok) throw new Error(`record failed (${r.status}): ${r.error}`);
  log(`recorded ${applied.length} applied migrations in supabase_migrations.schema_migrations → ${JSON.stringify(r.rows)}`);
  if (Object.keys(p.skipped).length) log(`NOT recorded (skipped): ${Object.keys(p.skipped).join(", ")}`);
}
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

// ── main ──────────────────────────────────────────────────────────────────────
mkdirSync(OUT_DIR, { recursive: true });
assertTarget(API);
const [mode, a1, a2] = process.argv.slice(2);
try {
  if (mode === "--dry-run") await replay(true);
  else if (mode === undefined) await replay(false);
  else if (mode === "--skip") skip(a1, a2);
  else if (mode === "--defer") deferBy(a1, a2);
  else if (mode === "--report") await report();
  else if (mode === "--record") await record();
  else if (mode === "--compare") await compare();
  else throw new Error(`unknown option ${mode}`);
} catch (e) {
  console.error(`\n${(e as Error).message}`);
  process.exit(1);
}
