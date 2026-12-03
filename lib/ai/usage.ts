import "server-only";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * Records the REAL token count of one Claude call in `ai_usage` (0942). Every Claude call in
 * the app passes its response's `usage` through here — that log is what the client is billed
 * from (tokens × the provider's multiplier, `lib/ai/billing.ts`).
 *
 * Written with the service-role client because no logged-in user may touch `ai_usage`.
 * NEVER THROWS and is never awaited on the user's path in a way that can fail it: a billing
 * log that breaks the PO reader would cost the client the feature they are paying for.
 */

export type AiFeature = "po_import" | "smart_reply" | "costing_read" | "ask_agent";

export const AI_FEATURE_LABEL: Record<AiFeature, string> = {
  po_import: "PO Import",
  smart_reply: "Smart Reply",
  // 0943 — Sample Costing ▸ Read tech pack (doc/sample/ai-costing-implementation-plan.md, Part A).
  costing_read: "Tech Pack Reader",
  // 5001 (GarmentS-only) — Ask GarmentS, the read-only assistant (lib/ai/ask/).
  ask_agent: "Ask GarmentS",
};

type Usage = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
} | null | undefined;

export async function recordAiUsage(feature: AiFeature, model: string, usage: Usage, userId: string | null): Promise<void> {
  if (!usage) return;
  try {
    const { error } = await createAdminClient().from("ai_usage").insert({
      feature,
      model,
      input_tokens: usage.input_tokens ?? 0,
      output_tokens: usage.output_tokens ?? 0,
      cache_read_tokens: usage.cache_read_input_tokens ?? 0,
      cache_write_tokens: usage.cache_creation_input_tokens ?? 0,
      user_id: userId,
    });
    if (error) console.error(`[ai-usage] not recorded (${feature}): ${error.message}`);
  } catch (e) {
    console.error(`[ai-usage] not recorded (${feature}):`, e);
  }
}
