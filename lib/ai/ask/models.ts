/**
 * Ask GarmentS — which Claude model answers, and how hard it thinks (Phase A, 2026-12-02).
 *
 * One place, so the billing page (lib/ai/billing.ts prices every allowed model), the
 * route and the usage log can never disagree about what was called.
 *
 * - Model: Claude Haiku 5.5 by default since 2026-12-03 (was Opus 5.5). Priced in
 *   `USD_PER_MTOK`, so every chat is costed on the AI Billing page without a new row.
 * - Effort `medium`: this is look-up-and-answer work over six small tools, not
 *   long reasoning. Medium is also the model default; it is set explicitly so a
 *   future SDK default cannot change the bill silently.
 * - Thinking: adaptive. `display: "omitted"` — the
 *   operator sees the answer and the tool steps, not the reasoning.
 * - Fallbacks: server-side `"default"` — a policy decline is retried on the
 *   fallback model inside the same call instead of leaving the operator with nothing.
 * - Max 8 tool iterations: six tools, a question needs two or three; the cap is a
 *   guard against a loop, not a working limit.
 */
// 2026-12-03: default moved to Claude Haiku 5.5 for cost (see lib/ai/models.ts);
// ASK_MODEL in the environment switches it back up. Haiku 5.5 supports the same
// adaptive thinking, effort and server-side fallbacks used below.
import { aiModelFromEnv } from "../models";

export const ASK_MODEL = aiModelFromEnv("ASK_MODEL");
export const ASK_EFFORT = "medium" as const;
export const ASK_MAX_TOKENS = 16_000;
export const ASK_MAX_ITERATIONS = 8;
export const ASK_FALLBACK_BETA = "server-side-fallback-2026-07-01" as const;

/** Questions longer than this are refused before any call is made — a cost guard. */
export const ASK_MAX_QUESTION_CHARS = 2_000;
/** Only the latest turns are sent back to the model; older ones stay in the thread. */
export const ASK_HISTORY_TURNS = 12;

/**
 * Which provider answers Ask GarmentS. `AI_PROVIDER=openai` switches to OpenAI
 * (testing, user 2026-12-03); anything else — or unset — is Claude.
 */
export type AskProvider = "anthropic" | "openai";
export function askProvider(): AskProvider {
  return process.env.AI_PROVIDER?.trim().toLowerCase() === "openai" ? "openai" : "anthropic";
}
/** OpenAI model for Ask GarmentS; override with OPENAI_MODEL in .env.local. */
export const ASK_OPENAI_MODEL_DEFAULT = "gpt-4.1-mini";
