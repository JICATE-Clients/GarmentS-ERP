import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { getAppUser } from "@/lib/auth/server";
import { recordAiUsage } from "@/lib/ai/usage";
import { anthropicConfigured } from "@/lib/orders/po-import/anthropic";
import { techPackRequest, type TechPackInput } from "./request";
import { techPackSchema, type TechPack } from "./types";

/**
 * The one Claude call that reads a tech pack (plan Part A). The buyer-PO reader's
 * stance: server-only, NEVER THROWS — a result the screen turns into a sentence, and
 * an unset key is a normal state ("the reader is not set up"), not an error.
 */

export type TechPackResult =
  | { ok: true; pack: TechPack; model: string }
  | { ok: false; reason: "not_configured" | "refused" | "unreadable" | "failed"; detail: string };

export async function readTechPack(input: TechPackInput): Promise<TechPackResult> {
  if (!anthropicConfigured()) {
    return { ok: false, reason: "not_configured", detail: "Tech pack reading is not set up on this deployment (ANTHROPIC_API_KEY)." };
  }
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY!.trim(), timeout: 110_000, maxRetries: 1 });
  try {
    const res = await client.beta.messages.parse(techPackRequest(input));
    // 0942 / 0943 — every answered call is billed, refused or too long included.
    await recordAiUsage("costing_read", res.model, res.usage, (await getAppUser())?.id ?? null);
    if (res.stop_reason === "refusal") return { ok: false, reason: "refused", detail: "The document could not be read (the request was declined)." };
    if (res.stop_reason === "max_tokens") return { ok: false, reason: "unreadable", detail: "The tech pack is too long to read in one go. Upload the pages with the measurements and trims." };
    const checked = res.parsed_output ? techPackSchema.safeParse(res.parsed_output) : null;
    if (!checked?.success) return { ok: false, reason: "unreadable", detail: "The reader's answer did not match the expected shape. Try again." };
    return { ok: true, pack: checked.data, model: res.model };
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) return { ok: false, reason: "failed", detail: "The ANTHROPIC_API_KEY on this deployment was refused." };
    if (error instanceof Anthropic.RateLimitError) return { ok: false, reason: "failed", detail: "The reader is busy. Try again in a minute." };
    if (error instanceof Anthropic.BadRequestError) return { ok: false, reason: "unreadable", detail: `The file could not be read: ${error.message}` };
    if (error instanceof Anthropic.APIError) return { ok: false, reason: "failed", detail: `The reader answered ${error.status ?? "an error"}: ${error.message}` };
    return { ok: false, reason: "failed", detail: error instanceof Error ? error.message : String(error) };
  }
}
