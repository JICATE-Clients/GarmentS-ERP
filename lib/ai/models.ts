/**
 * Which Claude model each AI agent calls (GarmentS, cost decision 2026-12-03:
 * "we need to set most cost effective model").
 *
 * DEFAULT = Claude Haiku 5.5: $0.10 / $0.50 per M tokens (prompts ≤ 100k tokens),
 * against Opus 5.5's $4 / $20 — about 40× cheaper per call
 * (platform.claude.com/docs/en/about-claude/pricing, read 2026-12-03). Anthropic
 * positions it for "classification, extraction, and routing", which is exactly the
 * readers' job, and every reader result is checked by a person before it is saved.
 *
 * Switch one agent up without a code change, in .env.local / the deployment:
 *   AI_READER_MODEL=claude-sonnet-5-5   (PO reader + tech-pack reader)
 *   ASK_MODEL=claude-opus-5-5           (Ask GarmentS)
 * Only the models below are accepted — each is priced on the AI Billing page, so a
 * typo can never send calls to an unpriced (or unintended, expensive) model.
 */
export const AI_MODELS = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"] as const;
export type AiModel = (typeof AI_MODELS)[number];
export const AI_MODEL_DEFAULT: AiModel = "claude-haiku-5-5";

export function aiModelFromEnv(envName: "AI_READER_MODEL" | "ASK_MODEL"): AiModel {
  const v = process.env[envName]?.trim().toLowerCase();
  return (AI_MODELS as readonly string[]).includes(v ?? "") ? (v as AiModel) : AI_MODEL_DEFAULT;
}
