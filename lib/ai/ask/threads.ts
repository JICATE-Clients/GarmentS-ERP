import "server-only";
import { isMissingTable, type Db } from "./lookups";
import type { ToolTrace } from "./tools";

/**
 * Ask GarmentS — chat history (5002: ai_chat_threads / ai_chat_messages, own rows only).
 *
 * Written with the CALLER'S session client: RLS pins every row to auth.uid(), so a
 * request can only ever add to the caller's own threads.
 *
 * BEST-EFFORT, NEVER THROWS. Saving the transcript is a convenience; a chat that
 * answered correctly must not fail because the history could not be written —
 * including on a database where 5002 has not been applied yet (PGRST205), which is
 * reported once in the server log and otherwise ignored.
 */

export type SavedTurn = { threadId: string | null; saved: boolean; reason?: string };

function titleFrom(question: string): string {
  const t = question.replace(/\s+/g, " ").trim();
  return t.length > 80 ? `${t.slice(0, 77)}…` : t;
}

export async function saveTurn(
  db: Db,
  args: { threadId: string | null; question: string; answer: string; model: string; tools: ToolTrace[] },
): Promise<SavedTurn> {
  try {
    let threadId = args.threadId;
    if (threadId) {
      // Touch it (updated_at) — and learn whether it is really the caller's: RLS
      // returns no row for anyone else's id, and then a new thread is started.
      const { data, error } = await db.from("ai_chat_threads").update({ updated_at: new Date().toISOString() }).eq("id", threadId).select("id").maybeSingle();
      if (error) {
        if (isMissingTable(error.code)) return { threadId: null, saved: false, reason: "history tables not installed (5002)" };
        throw error;
      }
      if (!data) threadId = null;
    }
    if (!threadId) {
      const { data, error } = await db.from("ai_chat_threads").insert({ title: titleFrom(args.question) }).select("id").single();
      if (error) {
        if (isMissingTable(error.code)) return { threadId: null, saved: false, reason: "history tables not installed (5002)" };
        throw error;
      }
      threadId = (data as { id: string }).id;
    }
    const { error: mErr } = await db.from("ai_chat_messages").insert([
      { thread_id: threadId, role: "user", content: args.question.slice(0, 40_000) },
      {
        thread_id: threadId,
        role: "assistant",
        content: args.answer.slice(0, 40_000),
        model: args.model,
        // Which lookups produced the answer — name, input, a one-line note. Never the rows.
        tool_calls: args.tools.map((t) => ({ name: t.name, input: t.input, ok: t.ok, note: t.note })),
      },
    ]);
    if (mErr) throw mErr;
    return { threadId, saved: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : (e as { message?: string })?.message ?? String(e);
    console.error(`[ask-garments] chat not saved: ${msg}`);
    return { threadId: args.threadId, saved: false, reason: msg };
  }
}
