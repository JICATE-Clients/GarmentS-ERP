/**
 * check-ai-ready — before go-live (and after any key / billing change): will the
 * three AI agents work TODAY? (GarmentS, 2026-12-03)
 *
 *   npx tsx scripts/check-ai-ready.mts
 *
 * Checks, in order, and says in words what to fix:
 *  1. AI_FEATURES is on (Ask GarmentS and Unit Capacity exist only then).
 *  2. Which provider Ask uses (AI_PROVIDER) and that its key is present.
 *  3. ANTHROPIC_API_KEY answers: ONE request of 8 output tokens on the cheapest
 *     model — a fraction of a cent. This is the only check that catches an empty
 *     credit balance, which a key-format check cannot see. The PO reader and the
 *     tech-pack reader always use Claude, so this runs even when Ask uses OpenAI.
 *  4. The readers' request bodies still build (no API call).
 *
 * Never prints a key. Exit 0 = ready, 1 = not ready.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";

const ROOT = path.resolve(import.meta.dirname, "..");
const env = readFileSync(path.join(ROOT, ".env.local"), "utf8");
const val = (k: string) => env.match(new RegExp(`^${k}[ \\t]*=[ \\t]*"?([^"\\r\\n]*)"?`, "m"))?.[1]?.trim() || process.env[k]?.trim() || "";

let bad = 0;
const ok = (m: string) => console.log(`READY    ${m}`);
const no = (m: string) => { bad++; console.log(`NOT READY  ${m}`); };

// 1
if (val("AI_FEATURES").toLowerCase() === "on") ok("AI_FEATURES is on");
else no("AI_FEATURES is not 'on' — the ✨ Ask button and Unit Capacity are hidden.");

// 2
const provider = val("AI_PROVIDER").toLowerCase() === "openai" ? "openai" : "anthropic";
ok(`Ask GarmentS uses ${provider === "openai" ? `OpenAI (${val("OPENAI_MODEL") || "gpt-4.1-mini"})` : "Claude"}`);
if (provider === "openai" && !val("OPENAI_API_KEY")) no("AI_PROVIDER=openai but OPENAI_API_KEY is empty.");

// 3
const key = val("ANTHROPIC_API_KEY");
if (!key) {
  no("ANTHROPIC_API_KEY is empty — the PO reader and tech-pack reader will say 'not set up'.");
} else {
  if (!key.startsWith("sk-ant-api")) console.log("  note     the key does not start with sk-ant-api… — Console API keys do. Check it came from console.anthropic.com ▸ API Keys.");
  try {
    const m = await new Anthropic({ apiKey: key, maxRetries: 0, timeout: 30_000 }).messages.create({
      model: "claude-haiku-5-5",
      max_tokens: 8,
      messages: [{ role: "user", content: "Reply with OK." }],
    });
    ok(`ANTHROPIC_API_KEY works and the account has credit (answered "${m.content[0]?.type === "text" ? m.content[0].text.trim() : "?"}")`);
  } catch (e) {
    const msg = e instanceof Anthropic.APIError ? (e.error as { error?: { message?: string } })?.error?.message ?? e.message : String(e);
    if (/credit balance/i.test(msg)) no("The Anthropic account has NO CREDIT. Add credit at console.anthropic.com ▸ Settings ▸ Billing (a Claude.ai subscription does not pay for the API).");
    else if (e instanceof Anthropic.AuthenticationError) no("ANTHROPIC_API_KEY was refused — create a new key at console.anthropic.com ▸ API Keys.");
    else no(`Claude did not answer: ${msg}`);
  }
}

// 4
try {
  const { poReadRequest } = await import("../lib/orders/po-import/request");
  const { techPackRequest } = await import("../lib/sales/costing-read/request");
  const po = poReadRequest({ kind: "text", text: "a,b", fileName: "x.csv" });
  const tp = techPackRequest({ base64: "", mime: "application/pdf" });
  ok(`PO reader request builds (${po.model}); tech-pack reader request builds (${tp.model})`);
} catch (e) {
  no(`A reader's request no longer builds: ${e instanceof Error ? e.message : String(e)}`);
}

console.log(bad ? `\ncheck-ai-ready — NOT READY (${bad} problem${bad > 1 ? "s" : ""}).` : "\ncheck-ai-ready — all three agents are ready.");
process.exit(bad ? 1 : 0);
