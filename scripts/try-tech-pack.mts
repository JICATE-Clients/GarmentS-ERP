/**
 * TRY THE TECH PACK READER ON A REAL FILE — and score it against what a correct read
 * says (doc/sample/ai-costing-implementation-plan.md, Part A). This is how the reader
 * is "trained": run it on a buyer's real tech pack, read the score, fix the prompt
 * (`lib/sales/costing-read/request.ts`) or the vocabulary (`vocab.ts`), run again.
 *
 *   ANTHROPIC_API_KEY=… npx tsx scripts/try-tech-pack.mts <file.pdf|jpg|png> [expected.json]
 *
 *   e.g.  npx tsx scripts/try-tech-pack.mts ~/Downloads/001_1000143743_….pdf scripts/fixtures/tech-pack-clcc327.json
 *         npx tsx scripts/try-tech-pack.mts ~/Downloads/001_1000143660_….pdf scripts/fixtures/tech-pack-tse327.json
 *
 * Without an expected file it prints what was read. The call is a real, paid Claude
 * call; it is NOT written to `ai_usage` (a developer's trial, not the client's use).
 * Keep buyers' tech packs out of the repo — they are confidential; the fixture holds
 * only the values a correct read returns.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { techPackRequest } from "../lib/sales/costing-read/request";
import { techPackSchema, type TechPack } from "../lib/sales/costing-read/types";

const [file, expectedPath] = process.argv.slice(2);
if (!file) {
  console.error("Usage: npx tsx scripts/try-tech-pack.mts <file> [expected.json]");
  process.exit(2);
}
if (!process.env.ANTHROPIC_API_KEY?.trim()) {
  console.error("Set ANTHROPIC_API_KEY first (it is read from the environment, not from .env.local).");
  process.exit(2);
}
const mime = ({ ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" } as const)[extname(file).toLowerCase() as ".pdf"];
if (!mime) {
  console.error("Only a PDF, JPG, PNG or WEBP can be read.");
  process.exit(2);
}

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY.trim(), timeout: 180_000, maxRetries: 1 });
const t0 = Date.now();
const res = await client.beta.messages.parse(techPackRequest({ base64: readFileSync(file).toString("base64"), mime }));
const secs = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`model ${res.model} · ${secs}s · in ${res.usage.input_tokens} / out ${res.usage.output_tokens} tokens · stop ${res.stop_reason}`);
const parsed = techPackSchema.safeParse(res.parsed_output);
if (!parsed.success) {
  console.error("The answer did not match the schema:", parsed.error.issues.slice(0, 5));
  process.exit(1);
}
const got = parsed.data;
const out = file.replace(/\.[^.]+$/, "") + ".read.json";
writeFileSync(out, JSON.stringify(got, null, 2));
console.log(`answer written to ${out}`);

if (!expectedPath) process.exit(0);
const want = JSON.parse(readFileSync(expectedPath, "utf8")) as TechPack;

let pass = 0;
let total = 0;
const check = (ok: boolean, what: string, detail = "") => {
  total++;
  if (ok) pass++;
  console.log(`${ok ? "  ok  " : "  MISS"} ${what}${!ok && detail ? ` — ${detail}` : ""}`);
};
const norm = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();

check(norm(got.product.number) === norm(want.product.number), "product number", `${got.product.number}`);
check(norm(got.product.name).includes(norm(want.product.name)), "product name", `${got.product.name}`);
for (const c of want.components) {
  const g = got.components.find((x) => norm(x.name) === norm(c.name));
  check(!!g, `component ${c.name} found`);
  if (!g) continue;
  check(g.role === c.role, `  ${c.name} role ${c.role}`, `got ${g.role}`);
  check(g.gsm != null && c.gsm != null && Math.abs(g.gsm - c.gsm) <= 5, `  ${c.name} GSM ≈ ${c.gsm}`, `got ${g.gsm}`);
}
check(got.components.every((c) => !(c.grams === 0) && c.grams_by_size.every((x) => x.grams > 0)), "no 0 g weight from an empty PLM cell");
check(got.trims.every((t) => t.qty_per_garment !== 0), "no 0 consumption from an empty PLM cell");
check(got.rates.every((r) => r.rate > 0), "no $0.00 price");
check(got.measurements.unit === want.measurements.unit, `size chart unit ${want.measurements.unit}`, `got ${got.measurements.unit}`);
// Each chart point the fixture names, at the pack's own sample size (M, 7/8, …).
const sample = want.measurements.sample_size ?? "M";
check(norm(got.measurements.sample_size) === norm(sample), `sample size ${sample}`, `got ${got.measurements.sample_size}`);
for (const p of want.measurements.points.filter((x) => x.kind !== "other")) {
  const g = got.measurements.points.find((x) => x.kind === p.kind);
  const wm = p.values.find((v) => norm(v.size) === norm(sample))?.value;
  const gm = g?.values.find((v) => norm(v.size) === norm(sample))?.value;
  check(!!g && gm === wm && g.half_measure === p.half_measure, `chart ${p.kind} ${sample} = ${wm}${p.half_measure ? " (½)" : ""}`, `got ${g ? `${gm}${g.half_measure ? " (½)" : ""}` : "no such point"}`);
}
check(got.components.length === want.components.length, `${want.components.length} components (a line naming two parts is split)`, `got ${got.components.map((c) => c.name).join(", ")}`);
for (const t of want.trims) check(got.trims.some((x) => norm(x.name).includes(norm(t.name))), `trim ${t.name}`);
check(got.processes.every((p) => !/SCREEN|DTG|SUBLIMAT/i.test(p.name)), "artwork technique not guessed");
// A contradiction the fixture records must be noticed; none recorded, none is required.
if (want.notes) check(!!got.notes && /contradict|differ|but|says/i.test(got.notes), "the document's contradiction is noticed", `${got.notes}`);
check(got.construction.length >= 3, "construction notes kept", `${got.construction.length}`);
console.log(`\nscore ${pass} / ${total}`);
process.exit(pass === total ? 0 : 1);
