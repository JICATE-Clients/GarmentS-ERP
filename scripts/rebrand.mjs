// GarmentS is a demo copy of Raagam ERP, and merges from Raagam bring its name back.
//   npm run rebrand         rewrites the old name in text people can SEE
//   npm run check:brand     fails if any is left (inside build:check)
// Only string literals, templates and JSX text are touched. Comments, variable names and
// lower-case storage keys (`raagam-theme`) are left alone, so merges stay clean.
import ts from "typescript";
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

/** First match wins, so the longer names come first. */
const RULES = [
  [/Raagam Exports — garment export ERP/g, "Garment ERP — demo garment export system"],
  [/RAAGAM (EXPORTS|ERP)/g, "GARMENT ERP"],
  [/Raagam (Exports|ERP)/g, "Garment ERP"],
  [/Raagam HO\b/g, "Head Office"],
  [/Raagam (Pulse|Assist)/g, "Garment $1"],
  [/Raagam (default|Blue|Green|Gradient)\b/g, "Brand $1"],
  [/\/brand\/raagam-/g, "/brand/garment-"],
  [/Raagam(?!-)/g, "Garment ERP"],
  [/RAAGAM/g, "GARMENT ERP"],
];
/** Raagam's live site: never a place for GarmentS to send anyone. No safe automatic value. */
const LIVE_SITE = /raagam-exports\.vercel\.app/;

const check = process.argv.includes("--check");
const files = execSync("git ls-files -co --exclude-standard app components lib", { encoding: "utf8" })
  .split("\n")
  .filter((f) => /\.tsx?$/.test(f) && existsSync(f));

const K = ts.SyntaxKind;
const TEXT = new Set([
  K.StringLiteral, K.NoSubstitutionTemplateLiteral, K.JsxText,
  K.TemplateHead, K.TemplateMiddle, K.TemplateTail,
]);
let found = 0;
let live = 0;
for (const file of files) {
  const src = readFileSync(file, "utf8");
  if (!/raagam/i.test(src)) continue;
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits = [];
  const visit = (n) => {
    if (TEXT.has(n.kind)) {
      const start = n.getStart(sf);
      const old = src.slice(start, n.end);
      const at = `${file}:${sf.getLineAndCharacterOfPosition(start).line + 1}`;
      if (LIVE_SITE.test(old)) {
        live++;
        console.error(`${at}  points at Raagam's live site — fix by hand`);
      }
      const next = RULES.reduce((s, [re, to]) => s.replace(re, to), old);
      if (next !== old) {
        found++;
        edits.push([start, n.end, next]);
        if (check) console.error(`${at}  ${old.trim().slice(0, 90)}`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  if (check || !edits.length) continue;
  let out = src;
  for (const [a, b, text] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + text + out.slice(b);
  writeFileSync(file, out);
}
if (check && found) console.error(`\n${found} visible "Raagam" left. Run: npm run rebrand`);
else console.log(check ? "ok    no visible Raagam name" : `${found} places renamed`);
if (live || (check && found)) process.exit(1);
