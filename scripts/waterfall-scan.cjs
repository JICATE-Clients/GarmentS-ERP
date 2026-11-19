#!/usr/bin/env node
/**
 * WATERFALL SCAN (2026-11-19) — finds database round trips that wait for each
 * other without needing to.
 *
 * A screen's load time here is its count of SERIAL round trips (~250 ms each
 * to the database), not its row count: the Users page sat for seconds on
 * eleven back-to-back page reads of one table. This reads the TypeScript AST
 * and reports two shapes:
 *
 *   1. WATERFALL — awaited calls in one block where a later call uses nothing
 *      an earlier one produced (followed through the plain lines between them),
 *      so they could share one Promise.all.
 *   2. LOOP — an awaited `.from()` / `.rpc()` inside a loop: one trip per row.
 *
 * It is a REVIEW AID, not a gate. It cannot see order that matters for reasons
 * outside the data — a child delete that must run before its parent's, or a
 * read-then-write — which is why server actions are left out by default.
 *
 *   node scripts/waterfall-scan.cjs           page loaders and services
 *   node scripts/waterfall-scan.cjs --all     every server file, actions too
 */
const path = require("path");
const fs = require("fs");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const ALL = process.argv.includes("--all");
const LOADER = /(page\.tsx|layout\.tsx|service\.ts|loader|load[^/\\]*\.ts)$/;

const files = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name) && !e.name.endsWith(".d.ts")) files.push(p);
  }
};
for (const d of ["app", "lib", "components"]) walk(path.join(root, d));

// Awaits that cost no database trip (or are the request's own gate, run first by design).
const CHEAP = /^(createClient|createAdminClient|headers|cookies|searchParams|params|props\.\w+|requireUser|requirePermission|getAppUser|can|currentScreen|canViewHref)\b|\.auth\.getClaims\(/;
const DBISH = /\.(from|rpc)\(|fetchAll|service|load|get|list|fetch|select/i;

const idsIn = (node) => {
  const s = new Set();
  const visit = (n) => { if (ts.isIdentifier(n)) s.add(n.text); ts.forEachChild(n, visit); };
  visit(node);
  return s;
};
const boundBy = (st) => {
  const out = [];
  const visit = (n) => { if (ts.isIdentifier(n)) out.push(n.text); else ts.forEachChild(n, visit); };
  if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) visit(d.name);
  else if (ts.isExpressionStatement(st) && ts.isBinaryExpression(st.expression)) visit(st.expression.left);
  return out;
};
const awaitOf = (st) => {
  let e = null;
  if (ts.isVariableStatement(st) && st.declarationList.declarations.length === 1) e = st.declarationList.declarations[0].initializer;
  else if (ts.isExpressionStatement(st)) {
    e = st.expression;
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken) e = e.right;
  }
  return e && ts.isAwaitExpression(e) ? e : null;
};
// A statement that changes control flow ends a run: what follows it may not run at all.
const breaksRun = (st) =>
  ts.isReturnStatement(st) || ts.isThrowStatement(st) || ts.isIfStatement(st) || ts.isTryStatement(st) ||
  ts.isForStatement(st) || ts.isForOfStatement(st) || ts.isForInStatement(st) || ts.isWhileStatement(st) || ts.isSwitchStatement(st);
const isLoop = (n) =>
  ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n);

const waterfalls = [];
const loops = [];
for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  if (!src.includes("await") || /^\s*["']use client["']/.test(src)) continue;
  if (!ALL && !LOADER.test(f)) continue;
  const rel = path.relative(root, f);
  const sf = ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lineOf = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;

  const scanBlock = (stmts) => {
    let run = [];
    let bound = new Set();
    const flush = () => { if (run.length >= 2) waterfalls.push({ rel, run }); run = []; bound = new Set(); };
    for (const st of stmts) {
      const aw = awaitOf(st);
      const text = aw ? aw.expression.getText(sf).replace(/\s+/g, " ") : "";
      if (!aw || CHEAP.test(text) || !DBISH.test(text)) {
        if (breaksRun(st)) { flush(); continue; }
        // A plain line derived from an earlier result carries the dependency on.
        const used = idsIn(st);
        if ([...bound].some((b) => used.has(b))) for (const b of boundBy(st)) bound.add(b);
        continue;
      }
      const used = idsIn(aw);
      if ([...bound].some((b) => used.has(b))) flush();
      run.push({ line: lineOf(st), text: text.slice(0, 110) });
      for (const b of boundBy(st)) bound.add(b);
    }
    flush();
  };

  const visit = (n, loop) => {
    if (ts.isFunctionLike(n)) loop = null;
    if (ts.isBlock(n) || ts.isSourceFile(n)) scanBlock(n.statements);
    if (isLoop(n)) { ts.forEachChild(n, (c) => visit(c, n)); return; }
    if (loop && ts.isAwaitExpression(n)) {
      const t = n.expression.getText(sf).replace(/\s+/g, " ");
      if (/\.(from|rpc)\(/.test(t)) loops.push({ rel, line: lineOf(n), text: t.slice(0, 110) });
    }
    ts.forEachChild(n, (c) => visit(c, loop));
  };
  visit(sf, null);
}

waterfalls.sort((a, b) => b.run.length - a.run.length);
console.log(`WATERFALLS (${ALL ? "all server files" : "loaders and services"})`);
for (const w of waterfalls) {
  console.log(`  ${w.rel}:${w.run[0].line}  [${w.run.length} serial]`);
  for (const x of w.run) console.log(`      ${x.line}: ${x.text}`);
}
console.log(`\nAWAIT IN A LOOP (one trip per row)`);
for (const l of loops) console.log(`  ${l.rel}:${l.line}  ${l.text}`);
console.log(`\n${waterfalls.length} waterfall runs, ${loops.length} looped awaits`);
