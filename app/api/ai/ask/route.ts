import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { NextResponse } from "next/server";
import * as z from "zod/v4";
import { aiFeaturesEnabled } from "@/lib/ai/feature-flag";
import { recordAiUsage } from "@/lib/ai/usage";
import { ASK_EFFORT, ASK_FALLBACK_BETA, ASK_HISTORY_TURNS, ASK_MAX_ITERATIONS, ASK_MAX_QUESTION_CHARS, ASK_MAX_TOKENS, ASK_MODEL, ASK_OPENAI_MODEL_DEFAULT, askProvider } from "@/lib/ai/ask/models";
import { OpenAiAskError, runOpenAiAsk } from "@/lib/ai/ask/openai";
import { askAllowance } from "@/lib/ai/ask/limits";
import { describeAiError } from "@/lib/ai/errors";
import { ASK_SYSTEM_PROMPT } from "@/lib/ai/ask/prompt";
import { buildAskTools, type ToolTrace } from "@/lib/ai/ask/tools";
import { saveTurn } from "@/lib/ai/ask/threads";
import { todayIst } from "@/lib/ai/ask/lookups";
import { getAppUser } from "@/lib/auth/server";
import { createClient } from "@/lib/supabase/server";
import { fmtDate } from "@/lib/format";

/**
 * POST /api/ai/ask — Ask GarmentS (GarmentS-only, Phase A, 2026-12-02).
 *
 * Streams NDJSON, one event per line:
 *   {"type":"tool","name":"search_orders"}       a lookup started (shown as a step)
 *   {"type":"text","delta":"…"}                  answer text as it is written
 *   {"type":"done","threadId":…,"saved":bool}    finished; history saved or not
 *   {"type":"error","message":"…"}               a sentence for the operator
 *
 * Gates, in order: AI_FEATURES=on (else 404 — the feature does not exist here),
 * a logged-in user (401), an ANTHROPIC_API_KEY (503, "not set up" is a normal state).
 *
 * THE TOOLS RUN ON THE CALLER'S SESSION (`createClient()`), never the service role,
 * so the agent sees exactly what this user may open on the screens. The only
 * privileged write is `recordAiUsage`, which is the billing log every Claude call
 * in the app already goes through.
 */

const bodySchema = z.object({
  question: z.string().trim().min(1).max(ASK_MAX_QUESTION_CHARS),
  threadId: z.uuid().nullable().optional(),
  // Untrusted: text turns only, user/assistant only — never a "system" turn from the browser.
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(20_000) }))
    .max(100)
    .optional(),
});

type AskEvent =
  | { type: "tool"; name: string }
  | { type: "text"; delta: string }
  | { type: "done"; threadId: string | null; saved: boolean; model: string }
  | { type: "error"; message: string };

export async function POST(request: Request) {
  if (!aiFeaturesEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const user = await getAppUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const provider = askProvider();
  const keyName = provider === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY";
  const apiKey = process.env[keyName]?.trim();
  if (!apiKey) {
    return NextResponse.json({ error: `Ask GarmentS is not set up on this deployment (${keyName}).` }, { status: 503 });
  }

  // Daily ceiling per user, in billed calls (lib/ai/ask/limits.ts).
  const allowance = await askAllowance(user.id);
  if (!allowance.allowed) {
    return NextResponse.json(
      { error: `You have reached today's Ask GarmentS limit (${allowance.limit} look-ups). It resets at midnight.` },
      { status: 429 },
    );
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "The question could not be read." }, { status: 400 });
  }

  const db = await createClient();
  const trace: ToolTrace[] = [];
  const tools = buildAskTools(db, trace);

  // Keep the newest turns, and start on a user turn (the API requires it).
  const past = (body.history ?? []).slice(-ASK_HISTORY_TURNS * 2);
  while (past.length && past[0].role !== "user") past.shift();
  const messages: BetaMessageParam[] = [
    ...past.map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: body.question },
    // Per-request facts go AFTER the cached prefix (tools → system), as an operator note.
    { role: "system", content: `Today is ${fmtDate(todayIst())} (IST).` },
  ];

  const client = new Anthropic({ apiKey, timeout: 120_000, maxRetries: 1 });
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: AskEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      let answer = "";
      let model: string = ASK_MODEL;
      try {
        if (provider === "openai") {
          const r = await runOpenAiAsk({
            apiKey,
            model: process.env.OPENAI_MODEL?.trim() || ASK_OPENAI_MODEL_DEFAULT,
            system: `${ASK_SYSTEM_PROMPT}

Today is ${fmtDate(todayIst())} (IST).`,
            messages: [...past.map((m) => ({ role: m.role, content: m.content })), { role: "user" as const, content: body.question }],
            tools,
            maxIterations: ASK_MAX_ITERATIONS,
            maxTokens: ASK_MAX_TOKENS,
            signal: request.signal,
            onText: (delta) => { answer += delta; send({ type: "text", delta }); },
            onTool: (name) => send({ type: "tool", name }),
            onUsage: (m, u) =>
              recordAiUsage("ask_agent", m, {
                input_tokens: (u.prompt_tokens ?? 0) - (u.prompt_tokens_details?.cached_tokens ?? 0),
                output_tokens: u.completion_tokens ?? 0,
                cache_read_input_tokens: u.prompt_tokens_details?.cached_tokens ?? 0,
                cache_creation_input_tokens: 0,
              } as Parameters<typeof recordAiUsage>[2], user.id),
          });
          model = r.model;
          if (r.finish === "length") send({ type: "error", message: "The answer was cut off. Ask a narrower question." });
          else if (r.finish === "content_filter") send({ type: "error", message: "This question was declined. Try asking it another way." });
          else if (r.finish === "tool_calls") send({ type: "error", message: "The question needed too many look-ups. Ask about one order or one thing at a time." });
          const saved = answer.trim()
            ? await saveTurn(db, { threadId: body.threadId ?? null, question: body.question, answer, model, tools: trace })
            : { threadId: body.threadId ?? null, saved: false };
          send({ type: "done", threadId: saved.threadId, saved: saved.saved, model });
          return;
        }
        const runner = client.beta.messages.toolRunner({
          model: ASK_MODEL,
          max_tokens: ASK_MAX_TOKENS,
          max_iterations: ASK_MAX_ITERATIONS,
          stream: true,
          betas: [ASK_FALLBACK_BETA],
          fallbacks: "default",
          thinking: { type: "adaptive" },
          output_config: { effort: ASK_EFFORT },
          system: [{ type: "text", text: ASK_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
          tools,
          messages,
        }, { signal: request.signal });

        let last: Anthropic.Beta.BetaMessage | null = null;
        for await (const turn of runner) {
          if (answer && !answer.endsWith("\n")) { answer += "\n\n"; send({ type: "text", delta: "\n\n" }); }
          turn.on("text", (delta) => { answer += delta; send({ type: "text", delta }); });
          turn.on("contentBlock", (block) => { if (block.type === "tool_use") send({ type: "tool", name: block.name }); });
          last = await turn.finalMessage();
          model = last.model;
          // Every iteration is a billed call — log each one (AGENTS.md: every Claude call).
          await recordAiUsage("ask_agent", last.model, last.usage, user.id);
        }

        if (last?.stop_reason === "refusal") {
          send({ type: "error", message: "This question was declined. Try asking it another way." });
        } else if (last?.stop_reason === "max_tokens") {
          send({ type: "error", message: "The answer was cut off. Ask a narrower question." });
        } else if (last?.stop_reason === "tool_use") {
          send({ type: "error", message: "The question needed too many look-ups. Ask about one order or one thing at a time." });
        }

        const saved = answer.trim()
          ? await saveTurn(db, { threadId: body.threadId ?? null, question: body.question, answer, model, tools: trace })
          : { threadId: body.threadId ?? null, saved: false };
        send({ type: "done", threadId: saved.threadId, saved: saved.saved, model });
      } catch (error) {
        // The operator sees a sentence; the server log keeps the real error (a 200 stream hides it otherwise).
        console.error("[ask] failed:", error instanceof Error ? error.message : error);
        send({ type: "error", message: describe(error) });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function describe(error: unknown): string {
  if (error instanceof OpenAiAskError) {
    if (error.status === 401) return "The OPENAI_API_KEY on this deployment was refused.";
    if (error.status === 429) return `OpenAI refused the request (429): ${error.message}`;
    return `OpenAI answered ${error.status}: ${error.message}`;
  }
  const f = describeAiError(error, "Ask GarmentS");
  // A question is not a file: say so in the operator's terms.
  return f.reason === "unreadable" ? `The question could not be sent: ${f.detail.replace(/^The file could not be read: /, "")}` : f.detail;
}
