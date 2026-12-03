import "server-only";
import type { buildAskTools } from "./tools";

/**
 * Ask GarmentS on OpenAI — the SECOND provider, for testing (user 2026-12-03:
 * "use the open ai, will test by using it"). Chosen by `AI_PROVIDER=openai`
 * (see `askProvider()` in ./models). Claude stays the default.
 *
 * Same six tools, same session-scoped lookups, same NDJSON to the browser — only
 * the model loop differs. Plain `fetch` to Chat Completions (stream + function
 * calling), so no new dependency enters package.json for a trial.
 *
 * The tools are the `betaZodTool` objects from ./tools: their `input_schema` is the
 * JSON Schema OpenAI needs, and `parse` + `run` validate and execute a call exactly
 * as Claude's tool runner does — one definition, two providers.
 */

type AskTool = ReturnType<typeof buildAskTools>[number];
type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type OpenAiUsage = { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };

export class OpenAiAskError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export type OpenAiAskResult = { model: string; finish: string | null; iterations: number };

export async function runOpenAiAsk(opts: {
  apiKey: string;
  model: string;
  system: string;
  messages: ChatMessage[];
  tools: AskTool[];
  maxIterations: number;
  maxTokens: number;
  signal: AbortSignal;
  onText: (delta: string) => void;
  onTool: (name: string) => void;
  onUsage: (model: string, usage: OpenAiUsage) => Promise<void>;
}): Promise<OpenAiAskResult> {
  const byName = new Map(opts.tools.map((t) => [t.name, t]));
  const functions = opts.tools.map((t) => ({
    type: "function" as const,
    function: { name: t.name, description: "description" in t ? t.description : "", parameters: "input_schema" in t ? t.input_schema : { type: "object" } },
  }));
  const convo: ChatMessage[] = [{ role: "system", content: opts.system }, ...opts.messages];
  let model = opts.model;
  let finish: string | null = null;

  for (let i = 1; i <= opts.maxIterations; i++) {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: opts.model,
        messages: convo,
        tools: functions,
        max_completion_tokens: opts.maxTokens,
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal: opts.signal,
    });
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      let msg = text.slice(0, 400);
      try { msg = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? msg; } catch { /* keep raw */ }
      throw new OpenAiAskError(msg, res.status);
    }

    // Read the SSE stream: text deltas go straight to the browser; tool-call
    // fragments arrive split across chunks and are stitched together by index.
    let content = "";
    const calls: ToolCall[] = [];
    let usage: OpenAiUsage | null = null;
    finish = null;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        const chunk = JSON.parse(data) as {
          model?: string;
          usage?: OpenAiUsage | null;
          choices?: Array<{
            finish_reason?: string | null;
            delta?: { content?: string | null; tool_calls?: Array<{ index: number; id?: string; function?: { name?: string; arguments?: string } }> };
          }>;
        };
        if (chunk.model) model = chunk.model;
        if (chunk.usage) usage = chunk.usage;
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finish = choice.finish_reason;
        const d = choice.delta;
        if (d?.content) { content += d.content; opts.onText(d.content); }
        for (const tc of d?.tool_calls ?? []) {
          const c = (calls[tc.index] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
          if (tc.id) c.id = tc.id;
          if (tc.function?.name) c.function.name += tc.function.name;
          if (tc.function?.arguments) c.function.arguments += tc.function.arguments;
        }
      }
    }
    // Every iteration is a billed call — log each one, as the Claude path does.
    if (usage) await opts.onUsage(model, usage);

    const toolCalls = calls.filter(Boolean);
    if (!toolCalls.length) return { model, finish, iterations: i };

    convo.push({ role: "assistant", content: content || null, tool_calls: toolCalls });
    for (const call of toolCalls) {
      opts.onTool(call.function.name);
      const tool = byName.get(call.function.name);
      let result: string;
      if (!tool) {
        result = JSON.stringify({ error: `Unknown tool ${call.function.name}` });
      } else {
        try {
          const parsed = tool.parse(JSON.parse(call.function.arguments || "{}"));
          // Each tool validates its own input in parse(); the union of six input types is not one type.
          const out = await (tool.run as (args: unknown) => Promise<unknown>)(parsed);
          result = typeof out === "string" ? out : JSON.stringify(out);
        } catch (e) {
          result = JSON.stringify({ error: `Invalid tool input — ${e instanceof Error ? e.message : String(e)}` });
        }
      }
      convo.push({ role: "tool", tool_call_id: call.id, content: result });
    }
    if (content) opts.onText("\n\n");
  }
  return { model, finish: "tool_calls", iterations: opts.maxIterations };
}
