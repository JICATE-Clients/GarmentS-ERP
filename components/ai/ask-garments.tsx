"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  CalendarRange,
  Check,
  ChevronRight,
  ClipboardCheck,
  Copy,
  Loader2,
  Mic,
  PackageSearch,
  Sparkles,
  Square,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { Sheet } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useTamilTyping } from "@/components/ui/use-tamil-typing";
import { useVoiceTyping } from "@/components/ui/use-voice-typing";
import { cn } from "@/lib/utils";
import { AskMarkdown } from "./ask-markdown";
import css from "./ask-garments.module.css";

/**
 * Ask GarmentS — the ✨ Ask launcher and its right-hand chat Sheet (GarmentS-only,
 * Phase A, 2026-12-02). Rendered by ONE line in `app/(app)/layout.tsx`, and only
 * when `aiFeaturesEnabled()` is true on the server, so a Raagam merge never meets it.
 *
 * Talks to POST /api/ai/ask, which streams NDJSON (see that route). The browser keeps
 * the visible transcript and sends the text turns back as `history`; the server
 * re-validates them and saves the thread (5002) under the caller's own session.
 *
 * Keyboard: Ctrl+Enter sends (plain Enter is a new line — the Textarea contract);
 * Esc closes the Sheet, as on every Sheet. Closing while an answer streams stops it.
 *
 * Voice: the same microphone as the HR reason boxes (`use-voice-typing.ts`), in English
 * or Tamil. What is said is added to the question box to be read before it is sent.
 */

type Turn = { role: "user" | "assistant"; content: string; tools: string[]; error?: string };

const TOOL_LABEL: Record<string, string> = {
  find_orders: "Finding orders",
  get_order: "Reading the order",
  count_orders: "Counting orders",
  pieces_by_month: "Adding up pieces by month",
  free_capacity: "Working out free capacity",
  late_ta_steps: "Checking late T&A steps",
  pending_approvals: "Checking your approvals",
  search_purchase_orders: "Searching purchase orders",
  stock_on_hand: "Checking stock",
  unit_capacity: "Checking unit capacity",
};

/** The opening questions — one per kind of work, each with its own glyph. */
const SUGGESTIONS: { icon: LucideIcon; title: string; question: string }[] = [
  { icon: PackageSearch, title: "Upcoming deliveries", question: "Which orders deliver in the next 30 days?" },
  { icon: ClipboardCheck, title: "My approvals", question: "What is waiting for my approval?" },
  { icon: CalendarRange, title: "Pieces by month", question: "How many pieces are due each month for the next 6 months?" },
  { icon: AlertTriangle, title: "Late T&A steps", question: "Which T&A steps are late?" },
  { icon: Truck, title: "Late purchases", question: "Which purchase orders are late?" },
];

const MAX_CHARS = 2000;

export function AskGarments() {
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [threadId, setThreadId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [turns]);

  const voice = useVoiceTyping({
    // As said: a question is not a stored value, so no capitals and no Tamil spelling.
    onPhrase: (text) => {
      const said = text.trim();
      if (said) setDraft((d) => (d && !/\s$/.test(d) ? `${d} ${said}` : d + said).slice(0, MAX_CHARS));
    },
    langKey: "ask-voice-lang",
    defaultLang: "en-IN",
  });
  const tamil = voice.lang === "ta-IN";
  // With த on, Tanglish turns into Tamil as it is typed; codes and CAPITALS stay English.
  const tamilKeys = useTamilTyping({ on: tamil, onValueChange: setDraft, keepCodes: true });
  const send = () => void ask(tamilKeys.finish(draft));

  // Leaving the chat stops a running answer (a stream nobody reads still costs tokens).
  useEffect(() => {
    if (!open) abortRef.current?.abort();
  }, [open]);

  function close() {
    voice.cancel();
    setOpen(false);
  }

  const patchLast = (fn: (t: Turn) => Turn) =>
    setTurns((prev) => (prev.length ? [...prev.slice(0, -1), fn(prev[prev.length - 1])] : prev));

  async function ask(question: string) {
    const q = question.trim();
    if (!q || pending) return;
    voice.cancel();
    const history = turns.filter((t) => !t.error && t.content).map((t) => ({ role: t.role, content: t.content }));
    setTurns((prev) => [...prev, { role: "user", content: q, tools: [] }, { role: "assistant", content: "", tools: [] }]);
    setDraft("");
    setPending(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await fetch("/api/ai/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q, threadId, history }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const msg = await res.json().then((j: { error?: string }) => j.error).catch(() => null);
        patchLast((t) => ({ ...t, error: msg ?? `Ask GarmentS answered ${res.status}.` }));
        return;
      }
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
          if (!line) continue;
          const ev = JSON.parse(line) as
            | { type: "text"; delta: string }
            | { type: "tool"; name: string }
            | { type: "done"; threadId: string | null }
            | { type: "error"; message: string };
          if (ev.type === "text") patchLast((t) => ({ ...t, content: t.content + ev.delta }));
          else if (ev.type === "tool") patchLast((t) => ({ ...t, tools: [...t.tools, ev.name] }));
          else if (ev.type === "error") patchLast((t) => ({ ...t, error: ev.message }));
          else if (ev.type === "done" && ev.threadId) setThreadId(ev.threadId);
        }
      }
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === "AbortError";
      patchLast((t) => ({ ...t, error: aborted ? "Stopped." : "The connection was lost. Try again." }));
    } finally {
      setPending(false);
      abortRef.current = null;
    }
  }

  function newChat() {
    voice.cancel();
    abortRef.current?.abort();
    setTurns([]);
    setThreadId(null);
    setDraft("");
  }

  return (
    <>
      {/* ABOVE AN EDITOR'S SAVE BAR, never on it (screenshot 4479: it covered Save). */}
      <div className="fixed bottom-20 right-4 z-40 md:bottom-6 md:right-6 print:hidden [body:has(main_[data-focus-region=footer])_&]:bottom-36 md:[body:has(main_[data-focus-region=footer])_&]:bottom-24">
        <button type="button" onClick={() => setOpen(true)} aria-label="Ask GarmentS" title="Ask GarmentS" className={css.launch}>
          <span className={css.orb}>
            <Sparkles className="h-5 w-5" />
          </span>
          <span className="hidden pr-4 text-left leading-tight md:block">
            <span className="block text-sm font-semibold text-foreground">Ask AI</span>
            <span className="block text-[11px] text-muted-foreground">Orders, stock, T&amp;A</span>
          </span>
        </button>
      </div>

      <Sheet
        open={open}
        onClose={close}
        title={
          <span className="inline-flex items-center gap-2.5">
            <span className={cn("flex h-9 w-9 items-center justify-center rounded-full", css.mark)}>
              <Sparkles className="h-4.5 w-4.5" />
            </span>
            <span className="leading-tight">
              Ask GarmentS
              <span className="block text-xs font-normal text-muted-foreground">Answers from your own records</span>
            </span>
          </span>
        }
        fullScreen={false}
        size="sm"
        headerActions={
          turns.length ? (
            <Button variant="ghost" size="sm" onClick={newChat}>
              New chat
            </Button>
          ) : null
        }
        footer={
          <div className="w-full space-y-2">
            {(voice.listening || voice.problem) && (
              <p role="status" className={cn("px-3 text-xs", voice.listening ? "text-muted-foreground" : "text-danger")}>
                {voice.listening ? voice.heard || `Listening in ${tamil ? "Tamil" : "English"}…` : voice.problem}
              </p>
            )}
            {tamilKeys.typing && (
              <p className="px-3 text-xs text-muted-foreground">
                {tamilKeys.typing} → <span className="text-sm font-medium text-foreground">{tamilKeys.preview}</span>
              </p>
            )}
            <div className={cn("flex items-end gap-2 rounded-[28px] p-1.5 pl-2", css.composer)}>
              {/* One language for both typing and the mic. */}
              <button
                type="button"
                onClick={() => voice.pickLang(tamil ? "en-IN" : "ta-IN")}
                aria-label={`Typing and speaking in ${tamil ? "Tamil" : "English"}. Switch to ${tamil ? "English" : "Tamil"}`}
                title={tamil ? "Tamil: Tanglish turns into Tamil letters. Type in CAPITALS to keep English. Click for English" : "English. Click for Tamil"}
                className={cn("my-1.5 h-8 w-10 shrink-0 border-r border-border pr-2 text-xs font-semibold", css.accent)}
              >
                {tamil ? "த" : "EN"}
              </button>
              <div className="relative my-1 min-w-0 flex-1">
                {/* Drawn here: field placeholders are switched off app-wide (lib/ui/placeholders.ts). */}
                {!draft && (
                  <span aria-hidden className="pointer-events-none absolute inset-y-0 left-1 flex items-center truncate text-base text-muted-foreground md:text-sm">
                    {tamil ? "Tanglish-la type pannunga…" : "Ask anything about your work…"}
                  </span>
                )}
                {/* caps-input: exempt -- a question to the assistant is not a stored field value */}
                <Textarea
                  uppercase={false}
                  value={draft}
                  lang={tamil ? "ta" : undefined}
                  onChange={tamilKeys.onChange}
                  onBlur={tamilKeys.onBlur}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      e.stopPropagation();
                      send();
                    }
                  }}
                  rows={1}
                  maxLength={MAX_CHARS}
                  aria-label="Your question"
                  className={cn("resize-none border-0 bg-transparent px-1 py-2 focus-visible:ring-0", css.box)}
                />
              </div>
              {/* One round button, always the next step: stop · finish speaking · send · speak. */}
              {pending ? (
                <RoundButton label="Stop answering" onClick={() => abortRef.current?.abort()}>
                  <Square className="h-4 w-4 fill-current" />
                </RoundButton>
              ) : voice.listening ? (
                <RoundButton label="Finish speaking" onClick={voice.stop} className={css.listening}>
                  <Square className="h-4 w-4 fill-current" />
                </RoundButton>
              ) : draft.trim() || !voice.supported ? (
                <RoundButton label="Send (Ctrl+Enter)" onClick={send} disabled={!draft.trim()}>
                  <ArrowUp className="h-5 w-5" />
                </RoundButton>
              ) : (
                <RoundButton label="Speak your question" onClick={voice.start}>
                  <Mic className="h-5 w-5" />
                </RoundButton>
              )}
            </div>
            <p className="text-center text-[11px] text-muted-foreground"><span className="hidden md:inline">Ctrl + Enter to send · </span>Check key figures before acting</p>
          </div>
        }
      >
        <div data-talking={turns.length ? "" : undefined} className={cn("gap-6 py-3 text-sm", css.ask)}>
          {turns.length === 0 && (
            <div className="flex flex-1 flex-col gap-6">
              <h3 className={css.greeting}>
                How can I help you <em>today?</em>
              </h3>
              <div className="my-auto flex flex-wrap justify-center gap-2.5">
                {SUGGESTIONS.map(({ icon: Icon, title, question }) => (
                  <button
                    key={question}
                    type="button"
                    title={question}
                    onClick={() => void ask(question)}
                    className={cn("inline-flex h-11 items-center gap-2.5 rounded-2xl px-4 text-sm text-foreground", css.pill)}
                  >
                    <Icon className={cn("h-4 w-4 shrink-0", css.accent)} />
                    {title}
                  </button>
                ))}
              </div>
            </div>
          )}

          {turns.map((t, i) => {
            const live = pending && i === turns.length - 1;
            if (t.role === "user") {
              return (
                <div key={i} className="flex justify-end">
                  <p className={cn("max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md px-3.5 py-2 text-foreground", css.bubble)}>
                    {t.content}
                  </p>
                </div>
              );
            }
            const working = live && !t.content && !t.error;
            return (
              <div key={i} className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                  <span className={cn("flex h-5 w-5 items-center justify-center rounded-full", css.mark)}>
                    <Sparkles className="h-3 w-3" />
                  </span>
                  Ask GarmentS
                </div>

                {working ? (
                  // While it works: ONE line saying what it is doing now.
                  <p className="flex items-center gap-2 text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {t.tools.length ? `${TOOL_LABEL[t.tools[t.tools.length - 1]] ?? "Looking it up"}…` : "Thinking…"}
                  </p>
                ) : (
                  t.tools.length > 0 && (
                    // Once answered: the look-ups fold into one quiet line, opened on demand.
                    <details className="group text-xs text-muted-foreground">
                      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-md hover:text-foreground">
                        <ChevronRight className="h-3 w-3 transition-transform group-open:rotate-90" />
                        Checked {t.tools.length} {t.tools.length === 1 ? "source" : "sources"}
                      </summary>
                      <ul className="mt-1.5 space-y-1 border-l border-border pl-3">
                        {t.tools.map((name, k) => (
                          <li key={k} className="flex items-center gap-1.5">
                            <Check className="h-3 w-3 text-success" />
                            {TOOL_LABEL[name] ?? name}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )
                )}

                {t.content && (
                  <div className="text-foreground">
                    <AskMarkdown text={t.content} />
                  </div>
                )}
                {t.error && (
                  <p className="rounded-control border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger">{t.error}</p>
                )}
                {t.content && !live && <CopyAnswer text={t.content} />}
              </div>
            );
          })}
          <div ref={endRef} />
        </div>
      </Sheet>
    </>
  );
}

/** The composer's round button. Not `<Button>`: the assistant's mic is a circle by design. */
function RoundButton({ label, className, ...props }: { label: string } & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-full", css.round, className)}
      {...props}
    />
  );
}

/** Copy one answer as plain text — to paste into a mail or a WhatsApp to the buyer. */
function CopyAnswer({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
      aria-label="Copy answer"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
